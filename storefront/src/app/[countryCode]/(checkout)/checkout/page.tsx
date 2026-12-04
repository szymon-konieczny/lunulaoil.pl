import { retrieveCart } from "@lib/data/cart"
import { retrieveCustomer } from "@lib/data/customer"
import { HttpTypes } from "@medusajs/types"
import CartLoadError from "@modules/cart/components/cart-load-error"
import PaymentWrapper from "@modules/checkout/components/payment-wrapper"
import CheckoutForm from "@modules/checkout/templates/checkout-form"
import CheckoutSummary from "@modules/checkout/templates/checkout-summary"
import { Metadata } from "next"
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Zamówienie",
}

export default async function Checkout() {
  let cart: HttpTypes.StoreCart | null = null

  try {
    cart = await retrieveCart()
  } catch (error) {
    // Awaria pobrania koszyka w kasie. notFound() mowiloby klientowi, ze jego
    // koszyk nie istnieje, i kazalo czyscic cookie - na najdrozszej stronie
    // w sklepie to najgorsza mozliwa rada.
    console.error("Nie udało się pobrać koszyka w kasie:", error)
    return <CartLoadError />
  }

  if (!cart) {
    return notFound()
  }

  const customer = await retrieveCustomer()

  return (
    <div className="grid grid-cols-1 small:grid-cols-[1fr_416px] content-container gap-x-40 py-12">
      <PaymentWrapper cart={cart}>
        <CheckoutForm cart={cart} customer={customer} />
      </PaymentWrapper>
      <CheckoutSummary cart={cart} />
    </div>
  )
}
