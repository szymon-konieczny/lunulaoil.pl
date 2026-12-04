"use server"

import { sdk } from "@lib/config"
import medusaError from "@lib/util/medusa-error"
import { isValidNip, normalizeNip } from "@lib/util/nip"
import { HttpTypes } from "@medusajs/types"
import { revalidateTag } from "next/cache"
import { redirect } from "next/navigation"
import {
  getAuthHeaders,
  getCacheOptions,
  getCacheTag,
  getCartId,
  getPendingPromoCode,
  removeCartId,
  removePendingPromoCode,
  setCartId,
} from "./cookies"
import { getRegion } from "./regions"
import { getLocale } from "@lib/data/locale-actions"

// Jak dlugo odczyt koszyka moze isc z cache Next.js. Mutacje ze storefrontu i
// tak wolaja revalidateTag od razu, wiec to jest gorna granica dla zmian
// zrobionych POZA storefrontem (panel, skrypt, cron paynow-reconcile). Bez tego
// force-cache trzymal odpowiedz w nieskonczonosc - 2026-12-04 strona koszyka
// renderowala koszyk skasowany z bazy cztery godziny wczesniej.
const CART_CACHE_SECONDS = 30

/**
 * Retrieves a cart by its ID. If no ID is provided, it will use the cart ID from the cookies.
 * @param cartId - optional - The ID of the cart to retrieve.
 * @returns Koszyk albo null, gdy uzywalnego koszyka nie ma: brak cookie, koszyk
 *   zniknal z backendu (404) albo jest juz zamowieniem (completed_at).
 * @throws gdy koszyka nie udalo sie pobrac (backend nie odpowiada, 500, timeout).
 *   Wczesniej kazdy taki blad byl tutaj zamieniany na null, a strona koszyka
 *   pokazywala wtedy "Twoj koszyk jest pusty" - klamstwo, ktorego nic nie logowalo.
 */
export async function retrieveCart(cartId?: string, fields?: string) {
  const id = cartId || (await getCartId())
  fields ??=
    "*items, *region, *items.product, *items.product.images, *items.product.shipping_profile, *items.variant, *items.thumbnail, *items.metadata, +items.total, *promotions, +shipping_methods.name, +completed_at"

  if (!id) {
    return null
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const next = {
    ...(await getCacheOptions("carts")),
    revalidate: CART_CACHE_SECONDS,
  }

  const cart = await sdk.client
    .fetch<HttpTypes.StoreCartResponse>(`/store/carts/${id}`, {
      method: "GET",
      query: {
        fields,
      },
      headers,
      next,
      cache: "force-cache",
    })
    .then(({ cart }: { cart: HttpTypes.StoreCart }) => cart)
    .catch((error: unknown) => {
      // 404 to jedyny blad, ktory naprawde znaczy "nie ma takiego koszyka"
      // (wygasl, zostal skasowany). Cala reszta to awaria i musi poleciec dalej.
      if ((error as { status?: number })?.status === 404) {
        return null
      }

      throw error
    })

  // Zakonczony koszyk to juz zamowienie, ale backend oddaje go normalnie:
  // 200 z pozycjami i totalem. Bez tej kontroli klient, ktoremu cookie zostalo
  // po zamowieniu (albo ktoremu cron paynow-reconcile zamknal koszyk pod reka),
  // widzial "koszyk-widmo" z juz kupionymi produktami, a kazde dodanie do
  // koszyka konczylo sie 400 "Cart is already completed" i martwym przyciskiem.
  if (cart?.completed_at) {
    return null
  }

  return cart
}

export async function getOrSetCart(countryCode: string) {
  const region = await getRegion(countryCode)

  if (!region) {
    throw new Error(`Region not found for country code: ${countryCode}`)
  }

  // completed_at musi byc w tej waskiej liscie pol - bez niego retrieveCart nie
  // rozpozna zakonczonego koszyka i doklejalibysmy pozycje do zamowienia.
  // Blad inny niz 404 leci wyzej: lepiej, zeby dodanie do koszyka sie nie udalo,
  // niz zeby chwilowa awaria backendu zalozyla drugi koszyk i osierocila ten,
  // ktory klient wlasnie kompletuje.
  let cart = await retrieveCart(undefined, "id,region_id,completed_at")

  const headers = {
    ...(await getAuthHeaders()),
  }

  if (!cart) {
    const locale = await getLocale()
    const cartResp = await sdk.store.cart.create(
      { region_id: region.id, locale: locale || undefined },
      {},
      headers
    )
    cart = cartResp.cart

    await setCartId(cart.id)

    const cartCacheTag = await getCacheTag("carts")
    revalidateTag(cartCacheTag)
  }

  if (cart && cart?.region_id !== region.id) {
    await sdk.store.cart.update(cart.id, { region_id: region.id }, {}, headers)
    const cartCacheTag = await getCacheTag("carts")
    revalidateTag(cartCacheTag)
  }

  return cart
}

export async function updateCart(data: HttpTypes.StoreUpdateCart) {
  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("No existing cart found, please create one before updating")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .update(cartId, data, {}, headers)
    .then(async ({ cart }: { cart: HttpTypes.StoreCart }) => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)

      const fulfillmentCacheTag = await getCacheTag("fulfillment")
      revalidateTag(fulfillmentCacheTag)

      return cart
    })
    .catch(medusaError)
}

export async function addToCart({
  variantId,
  quantity,
  countryCode,
}: {
  variantId: string
  quantity: number
  countryCode: string
}) {
  if (!variantId) {
    throw new Error("Missing variant ID when adding to cart")
  }

  const cart = await getOrSetCart(countryCode)

  if (!cart) {
    throw new Error("Error retrieving or creating cart")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  await sdk.store.cart
    .createLineItem(
      cart.id,
      {
        variant_id: variantId,
        quantity,
      },
      {},
      headers
    )
    .then(async () => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)

      const fulfillmentCacheTag = await getCacheTag("fulfillment")
      revalidateTag(fulfillmentCacheTag)
    })
    .catch(medusaError)

  // Apply a promo code carried in from a `?discount=CODE` link, now that the
  // cart has an item. No-op when there is no pending code.
  await applyPendingPromoCode()
}

export async function updateLineItem({
  lineId,
  quantity,
}: {
  lineId: string
  quantity: number
}) {
  if (!lineId) {
    throw new Error("Missing lineItem ID when updating line item")
  }

  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("Missing cart ID when updating line item")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  await sdk.store.cart
    .updateLineItem(cartId, lineId, { quantity }, {}, headers)
    .then(async () => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)

      const fulfillmentCacheTag = await getCacheTag("fulfillment")
      revalidateTag(fulfillmentCacheTag)
    })
    .catch(medusaError)
}

export async function deleteLineItem(lineId: string) {
  if (!lineId) {
    throw new Error("Missing lineItem ID when deleting line item")
  }

  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("Missing cart ID when deleting line item")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  await sdk.store.cart
    .deleteLineItem(cartId, lineId, {}, headers)
    .then(async () => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)

      const fulfillmentCacheTag = await getCacheTag("fulfillment")
      revalidateTag(fulfillmentCacheTag)
    })
    .catch(medusaError)
}

export async function setShippingMethod({
  cartId,
  shippingMethodId,
}: {
  cartId: string
  shippingMethodId: string
}) {
  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .addShippingMethod(cartId, { option_id: shippingMethodId }, {}, headers)
    .then(async () => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)
    })
    .catch(medusaError)
}

export async function initiatePaymentSession(
  cart: HttpTypes.StoreCart,
  data: HttpTypes.StoreInitializePaymentSession
) {
  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.payment
    .initiatePaymentSession(cart, data, {}, headers)
    .then(async (resp) => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)
      return resp
    })
    .catch(medusaError)
}

/**
 * Applies (REPLACE semantics) the given promo codes on the cart.
 *
 * Returns `{ error }` instead of throwing: server-action errors are masked in
 * production builds, so a thrown Medusa error would reach the client as the
 * generic "Server Components render" message. Medusa also silently skips codes
 * that exist but don't apply (inactive/draft, campaign window, rules), so we
 * verify the codes actually landed on the cart and report the ones that didn't.
 */
export async function applyPromotions(
  codes: string[]
): Promise<{ error: string } | undefined> {
  const cartId = await getCartId()

  if (!cartId) {
    return { error: "Nie znaleziono koszyka" }
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  try {
    const { cart } = await sdk.store.cart.update(
      cartId,
      { promo_codes: codes },
      { fields: "id,*promotions" },
      headers
    )

    const cartCacheTag = await getCacheTag("carts")
    revalidateTag(cartCacheTag)

    const fulfillmentCacheTag = await getCacheTag("fulfillment")
    revalidateTag(fulfillmentCacheTag)

    const applied = new Set(
      (cart.promotions ?? [])
        .map((p) => p.code)
        .filter((c): c is string => Boolean(c))
    )
    const rejected = codes.filter((code) => !applied.has(code))

    if (rejected.length > 0) {
      return {
        error:
          rejected.length === 1
            ? `Kod „${rejected[0]}" jest nieaktywny lub nie spełnia warunków promocji`
            : `Kody ${rejected.map((c) => `„${c}"`).join(", ")} są nieaktywne lub nie spełniają warunków promocji`,
      }
    }
  } catch (e: any) {
    console.error("applyPromotions failed:", e?.message ?? e)

    // Medusa: "The promotion code X is invalid" — code doesn't exist
    if (typeof e?.message === "string" && e.message.includes("is invalid")) {
      return { error: "Nieprawidłowy kod promocyjny" }
    }

    return { error: "Nie udało się zastosować kodu. Spróbuj ponownie." }
  }
}

/**
 * Applies a promo code captured from a `?discount=CODE` link. Middleware stashes
 * the code in a cookie on landing; here (after a cart with items exists) we merge
 * it with any codes already on the cart and clear the cookie so it applies once.
 * Failures (invalid/expired code) are swallowed so the add-to-cart flow never breaks.
 */
export async function applyPendingPromoCode() {
  const code = await getPendingPromoCode()

  if (!code) {
    return
  }

  try {
    const cart = await retrieveCart(undefined, "id,*promotions")

    if (!cart) {
      return
    }

    const existing = (cart.promotions ?? [])
      .map((p) => p.code)
      .filter((c): c is string => Boolean(c))

    if (!existing.includes(code)) {
      await applyPromotions([...existing, code])
    }
  } catch {
    // invalid/expired code or a transient error — don't block the cart flow
  } finally {
    await removePendingPromoCode()
  }
}

export async function applyGiftCard(code: string) {
  //   const cartId = getCartId()
  //   if (!cartId) return "No cartId cookie found"
  //   try {
  //     await updateCart(cartId, { gift_cards: [{ code }] }).then(() => {
  //       revalidateTag("cart")
  //     })
  //   } catch (error: any) {
  //     throw error
  //   }
}

export async function removeDiscount(code: string) {
  // const cartId = getCartId()
  // if (!cartId) return "No cartId cookie found"
  // try {
  //   await deleteDiscount(cartId, code)
  //   revalidateTag("cart")
  // } catch (error: any) {
  //   throw error
  // }
}

export async function removeGiftCard(
  codeToRemove: string,
  giftCards: any[]
  // giftCards: GiftCard[]
) {
  //   const cartId = getCartId()
  //   if (!cartId) return "No cartId cookie found"
  //   try {
  //     await updateCart(cartId, {
  //       gift_cards: [...giftCards]
  //         .filter((gc) => gc.code !== codeToRemove)
  //         .map((gc) => ({ code: gc.code })),
  //     }).then(() => {
  //       revalidateTag("cart")
  //     })
  //   } catch (error: any) {
  //     throw error
  //   }
}

export async function submitPromotionForm(
  currentState: unknown,
  formData: FormData
) {
  const code = formData.get("code") as string
  const result = await applyPromotions([code])
  return result?.error
}

// TODO: Pass a POJO instead of a form entity here
export async function setAddresses(currentState: unknown, formData: FormData) {
  try {
    if (!formData) {
      throw new Error("No form data found when setting addresses")
    }
    const cartId = getCartId()
    if (!cartId) {
      throw new Error("No existing cart found when setting addresses")
    }

    const data = {
      shipping_address: {
        first_name: formData.get("shipping_address.first_name"),
        last_name: formData.get("shipping_address.last_name"),
        address_1: formData.get("shipping_address.address_1"),
        address_2: "",
        company: formData.get("shipping_address.company"),
        postal_code: formData.get("shipping_address.postal_code"),
        city: formData.get("shipping_address.city"),
        country_code: formData.get("shipping_address.country_code"),
        province: formData.get("shipping_address.province"),
        phone: formData.get("shipping_address.phone"),
      },
      email: formData.get("email"),
    } as any

    const sameAsBilling = formData.get("same_as_billing")
    if (sameAsBilling === "on") data.billing_address = data.shipping_address

    if (sameAsBilling !== "on")
      data.billing_address = {
        first_name: formData.get("billing_address.first_name"),
        last_name: formData.get("billing_address.last_name"),
        address_1: formData.get("billing_address.address_1"),
        address_2: "",
        company: formData.get("billing_address.company"),
        postal_code: formData.get("billing_address.postal_code"),
        city: formData.get("billing_address.city"),
        country_code: formData.get("billing_address.country_code"),
        province: formData.get("billing_address.province"),
        phone: formData.get("billing_address.phone"),
      }

    const requestInvoice = formData.get("request_invoice") === "on"
    if (requestInvoice) {
      const company = ((formData.get("invoice_company") as string) || "").trim()
      const nip = normalizeNip((formData.get("invoice_nip") as string) || "")
      if (!company) {
        throw new Error("Podaj nazwę firmy do faktury VAT.")
      }
      if (company.length > 200) {
        throw new Error("Nazwa firmy jest za długa (maks. 200 znaków).")
      }
      if (!isValidNip(nip)) {
        throw new Error("Nieprawidłowy numer NIP. Sprawdź wpisane dane.")
      }
      data.metadata = {
        invoice_requested: "true",
        invoice_company: company,
        invoice_nip: nip,
      }
    } else {
      // Medusa merges cart metadata per key; an empty string deletes the key,
      // so unchecking the invoice checkbox clears previously saved values.
      data.metadata = {
        invoice_requested: "",
        invoice_company: "",
        invoice_nip: "",
      }
    }

    await updateCart(data)
  } catch (e: any) {
    return e.message
  }

  redirect(
    `/${formData.get("shipping_address.country_code")}/checkout?step=delivery`
  )
}

/**
 * Places an order for a cart. If no cart ID is provided, it will use the cart ID from the cookies.
 * Redirects to the order confirmation on success; throws (with the backend's
 * reason) when Medusa refuses to complete the cart, so callers can surface it.
 * @param cartId - optional - The ID of the cart to place an order for.
 */
export async function placeOrder(cartId?: string) {
  const id = cartId || (await getCartId())

  if (!id) {
    throw new Error("No existing cart found when placing an order")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const cartRes = await sdk.store.cart
    .complete(id, {}, headers)
    .then(async (cartRes) => {
      const cartCacheTag = await getCacheTag("carts")
      revalidateTag(cartCacheTag)
      return cartRes
    })
    .catch(medusaError)

  if (cartRes?.type === "order") {
    const countryCode =
      cartRes.order.shipping_address?.country_code?.toLowerCase()

    const orderCacheTag = await getCacheTag("orders")
    revalidateTag(orderCacheTag)

    // await, bo redirect() rzuca od razu po tej linii - bez niego skasowanie
    // cookie bylo wyscigiem, a cookie po zamowieniu zostawia klienta z
    // koszykiem-widmem na max 7 dni (tyle zyje _medusa_cart_id).
    await removeCartId()
    redirect(`/${countryCode}/order/${cartRes?.order.id}/confirmed`)
  }

  // Medusa refused to complete the cart (payment not authorized, stock ran
  // out, …). A silent return here once cost us a paid-but-never-created order.
  throw new Error(
    cartRes?.error?.message || "Nie udało się sfinalizować zamówienia."
  )
}

/**
 * Updates the countrycode param and revalidates the regions cache
 * @param regionId
 * @param countryCode
 */
export async function updateRegion(countryCode: string, currentPath: string) {
  const cartId = await getCartId()
  const region = await getRegion(countryCode)

  if (!region) {
    throw new Error(`Region not found for country code: ${countryCode}`)
  }

  if (cartId) {
    await updateCart({ region_id: region.id })
    const cartCacheTag = await getCacheTag("carts")
    revalidateTag(cartCacheTag)
  }

  const regionCacheTag = await getCacheTag("regions")
  revalidateTag(regionCacheTag)

  const productsCacheTag = await getCacheTag("products")
  revalidateTag(productsCacheTag)

  redirect(`/${countryCode}${currentPath}`)
}

export async function listCartOptions() {
  const cartId = await getCartId()
  const headers = {
    ...(await getAuthHeaders()),
  }
  const next = {
    ...(await getCacheOptions("shippingOptions")),
  }

  return await sdk.client.fetch<{
    shipping_options: HttpTypes.StoreCartShippingOption[]
  }>("/store/shipping-options", {
    query: { cart_id: cartId },
    next,
    headers,
    cache: "force-cache",
  })
}
