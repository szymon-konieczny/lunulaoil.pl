import { Metadata } from "next"

import { listCartOptions, retrieveCart } from "@lib/data/cart"
import { retrieveCustomer, retrieveIsB2B } from "@lib/data/customer"
import { PriceModeProvider } from "@lib/context/price-mode-context"
import { getBaseURL } from "@lib/util/env"
import { StoreCartShippingOption } from "@medusajs/types"
import CartMismatchBanner from "@modules/layout/components/cart-mismatch-banner"
import Footer from "@modules/layout/templates/footer"
import Nav from "@modules/layout/templates/nav"
import FreeShippingPriceNudge from "@modules/shipping/components/free-shipping-price-nudge"

export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
}

export default async function PageLayout(props: { children: React.ReactNode }) {
  const customer = await retrieveCustomer()
  // Koszyk jest tu tylko dla paska darmowej wysylki i banera niezgodnosci,
  // wiec jego awaria nie moze wywrocic calego layoutu - traktujemy ja jak brak
  // koszyka, ale zostawiamy slad w logach.
  const cart = await retrieveCart().catch((error) => {
    console.error("Nie udało się pobrać koszyka w layoucie:", error)
    return null
  })
  const isB2B = await retrieveIsB2B()
  let shippingOptions: StoreCartShippingOption[] = []

  if (cart) {
    const { shipping_options } = await listCartOptions()

    shippingOptions = shipping_options
  }

  return (
    <PriceModeProvider mode={isB2B ? "net" : "gross"}>
      <Nav />
      {/* Spacer for fixed nav - hero pages handle their own spacing */}
      <div className="h-20" />
      {customer && cart && (
        <CartMismatchBanner customer={customer} cart={cart} />
      )}

      {cart && (
        <FreeShippingPriceNudge
          variant="popup"
          cart={cart}
          shippingOptions={shippingOptions}
        />
      )}
      {props.children}
      <Footer />
    </PriceModeProvider>
  )
}
