import { ExecArgs } from "@medusajs/framework/types"
import { updateShippingOptionsWorkflow } from "@medusajs/medusa/core-flows"

// Wylaczenie darmowej dostawy - powrot do plaskiego cennika.
const OPTIONS = [
  { id: "so_01KSVWZ71RW2WYWNNDH4SSRF4W", name: "Kurier InPost", base: 20.99 },
  { id: "so_01KSP3WTVC4TNSEF0PVY1DX0NM", name: "Paczkomat InPost", base: 18.99 },
]

export default async function freeShippingOff({ container }: ExecArgs) {
  const logger = container.resolve("logger")

  // Jedna opcja na jedno uruchomienie - patrz komentarz w free-shipping-on.ts.
  for (const o of OPTIONS) {
    await updateShippingOptionsWorkflow(container).run({
      input: [{ id: o.id, prices: [{ currency_code: "pln", amount: o.base }] }],
    })
    logger.info(`${o.name}: ${o.base} zl, bez progu`)
  }
}
