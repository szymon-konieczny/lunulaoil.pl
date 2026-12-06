import { retrieveCart } from "@lib/data/cart"
import CartDropdown from "../cart-dropdown"

export default async function CartButton() {
  // Licznik moze pokazac 0 przy awarii, ale niech to chociaz bedzie w logach.
  const cart = await retrieveCart().catch((error) => {
    console.error("Nie udało się pobrać koszyka dla licznika w navie:", error)
    return null
  })

  return <CartDropdown cart={cart} />
}
