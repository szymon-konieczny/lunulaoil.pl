import { retrieveCart } from "@lib/data/cart"
import { retrieveCustomer } from "@lib/data/customer"
import { HttpTypes } from "@medusajs/types"
import CartLoadError from "@modules/cart/components/cart-load-error"
import CartTemplate from "@modules/cart/templates"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Koszyk",
  description: "Zobacz swój koszyk",
}

export default async function Cart() {
  let cart: HttpTypes.StoreCart | null = null

  try {
    cart = await retrieveCart()
  } catch (error) {
    // Awaria pobrania koszyka. Nie renderujemy tu "Twoj koszyk jest pusty" -
    // klient z pelnym koszykiem przestawal wtedy kupowac, a my nie mielismy
    // o tym ani jednej linii w logach.
    console.error("Nie udało się pobrać koszyka na /cart:", error)
    return <CartLoadError />
  }

  const customer = await retrieveCustomer()

  return <CartTemplate cart={cart} customer={customer} />
}
