import { ExecArgs } from "@medusajs/framework/types"
import { updateShippingOptionsWorkflow } from "@medusajs/medusa/core-flows"

// Darmowa dostawa od progu wartosci koszyka (item_total, brutto, po rabatach).
const THRESHOLD = 200

const OPTIONS = [
  { id: "so_01KSVWZ71RW2WYWNNDH4SSRF4W", name: "Kurier InPost", base: 20.99 },
  { id: "so_01KSP3WTVC4TNSEF0PVY1DX0NM", name: "Paczkomat InPost", base: 18.99 },
]

export default async function freeShippingOn({ container }: ExecArgs) {
  const logger = container.resolve("logger")

  // UWAGA: jedna opcja na jedno uruchomienie workflow.
  // updateShippingOptionsWorkflow przypisuje ceny po INDEKSIE tablicy, a
  // upsertShippingOptionsStep nie zachowuje kolejnosci wejscia - przy dwoch
  // opcjach naraz cenniki trafiaja do zlych opcji.
  for (const o of OPTIONS) {
    await updateShippingOptionsWorkflow(container).run({
      input: [
        {
          id: o.id,
          prices: [
            { currency_code: "pln", amount: o.base },
            {
              currency_code: "pln",
              amount: 0,
              rules: [
                { attribute: "item_total", operator: "gte", value: THRESHOLD },
              ],
            },
          ],
        },
      ],
    })
    logger.info(`${o.name}: ${o.base} zl, 0 zl od ${THRESHOLD} zl`)
  }
}
