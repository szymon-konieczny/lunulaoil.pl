"use client"

import { Button, Heading, Text } from "@medusajs/ui"

/**
 * Pokazywane, gdy koszyka NIE UDALO SIE pobrac (backend nie odpowiada, 500,
 * timeout). Wczesniej w tym miejscu ladowal sie komunikat "Twoj koszyk jest
 * pusty", bo retrieveCart zamieniala kazdy blad na null - klient z pelnym
 * koszykiem dostawal informacje, ze nic w nim nie ma, i nic tego nie logowalo.
 */
const CartLoadError = () => {
  return (
    <div
      className="py-48 px-2 flex flex-col justify-center items-start"
      data-testid="cart-load-error"
    >
      <Heading
        level="h1"
        className="flex flex-row text-3xl-regular gap-x-2 items-baseline"
      >
        Koszyk
      </Heading>
      <Text className="text-base-regular mt-4 mb-6 max-w-[32rem]">
        Nie udało się teraz wczytać Twojego koszyka. Nic z niego nie zniknęło —
        odśwież stronę za chwilę.
      </Text>
      <Button variant="secondary" onClick={() => window.location.reload()}>
        Odśwież
      </Button>
    </div>
  )
}

export default CartLoadError
