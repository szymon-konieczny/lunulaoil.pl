import { ExecArgs } from "@medusajs/framework/types"
import { updateShippingOptionsWorkflow } from "@medusajs/medusa/core-flows"

// Darmowa dostawa od progu wartosci koszyka (item_total, brutto, po rabatach).
// Prog mozna podac w argumencie:
//   npx medusa exec src/scripts/free-shipping-on.ts 300
const DEFAULT_THRESHOLD = 300

const OPTIONS = [
  { id: "so_01KSVWZ71RW2WYWNNDH4SSRF4W", name: "Kurier InPost", base: 20.99 },
  { id: "so_01KSP3WTVC4TNSEF0PVY1DX0NM", name: "Paczkomat InPost", base: 18.99 },
]

export default async function freeShippingOn({ container, args }: ExecArgs) {
  const logger = container.resolve("logger")

  const raw = args?.[0]
  const threshold = raw === undefined ? DEFAULT_THRESHOLD : Number(raw)
  // Bez tej walidacji literowka w argumencie dalaby NaN albo 0, czyli darmowa
  // dostawe dla kazdego koszyka.
  if (!Number.isFinite(threshold) || threshold <= 0) {
    throw new Error(`Nieprawidlowy prog darmowej dostawy: "${raw}"`)
  }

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
                { attribute: "item_total", operator: "gte", value: threshold },
              ],
            },
          ],
        },
      ],
    })
    logger.info(`${o.name}: ${o.base} zl, 0 zl od ${threshold} zl`)
  }
}
