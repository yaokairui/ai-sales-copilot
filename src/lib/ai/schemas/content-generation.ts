import { z } from "zod"
import type { VariantDraft, VariantType } from "../../contracts"

import { variantDraftSchema, variantTypeSchema } from "../../contracts"

const draftSchema = z.strictObject({
  variantType: variantTypeSchema,
  title: z.string(),
  body: z.string(),
  hashtags: z.array(z.string()),
  callToAction: z.string(),
  styleNotes: z.string(),
  complianceNotes: z.string(),
})

const draftsSchema = z.strictObject({ variants: z.array(draftSchema) })

export const visionSchema = z.strictObject({
  subject: z.string(),
  scene: z.string(),
  visibleText: z.array(z.string()),
  visualElements: z.array(z.string()),
  theme: z.string(),
  marketingDetails: z.array(z.string()),
  uncertainties: z.array(z.string()),
})

export type VisionObservation = z.infer<typeof visionSchema>

function toResponseSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(schema, { target: "draft-7" })
  delete jsonSchema.$schema
  return jsonSchema
}

export const draftsResponseSchema = toResponseSchema(draftsSchema)
export const visionResponseSchema = toResponseSchema(visionSchema)

const validatedDraft = variantDraftSchema.strict().extend({
  styleNotes: variantDraftSchema.shape.styleNotes.min(1),
})

const validatedDrafts = z.strictObject({ variants: z.array(validatedDraft).min(1).max(3) })
const visionItems = z.array(z.string().trim().min(1).max(120)).max(10)
const validatedVision = visionSchema.extend({
  subject: z.string().trim().max(150),
  scene: z.string().trim().max(150),
  visibleText: visionItems,
  visualElements: visionItems,
  theme: z.string().trim().max(150),
  marketingDetails: visionItems,
  uncertainties: visionItems,
})

function decode(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function parseObservations(text: string): VisionObservation | null {
  const result = validatedVision.safeParse(decode(text))
  return result.success ? result.data : null
}

export function parseDrafts(text: string, requested: VariantType[]): VariantDraft[] | null {
  const result = validatedDrafts.safeParse(decode(text))
  if (!result.success || result.data.variants.length !== requested.length) return null

  const drafts = result.data.variants
  const bodies = new Set(drafts.map(({ body }) => body.toLowerCase().replace(/[\s\p{P}]/gu, "")))
  if (bodies.size !== requested.length) return null

  const byType = new Map(drafts.map((draft) => [draft.variantType, draft]))
  const ordered = requested.map((type) => byType.get(type))
  return ordered.every((draft) => draft !== undefined) ? ordered : null
}
