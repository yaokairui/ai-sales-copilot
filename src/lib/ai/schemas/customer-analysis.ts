import { z } from "zod";
import { idSchema } from "../../contracts";
import { businessDate, isoTime, levels } from "../../customer/contracts";

const rating = z.enum(levels);
const score = z.number().int().min(0).max(100);
const boundedList = z.array(z.string().trim().min(1).max(400)).max(8);
export const customerAnalysisDraft = z.strictObject({
  customerNeeds: boundedList,
  purchaseIntentLevel: rating,
  purchaseIntentScore: score.nullable(),
  purchaseStage: z.enum(["unknown", "exploring", "evaluating", "planning", "declined", "paused"]),
  customerValueLevel: rating,
  valueAssessmentType: z.enum(["actual", "potential", "insufficient_data"]),
  valueEvidence: boundedList,
  mainConcerns: boundedList,
  recommendedCalendarDate: businessDate.nullable(),
  dateEvidenceId: idSchema.nullable(),
  dateExpression: z.string().max(80).nullable(),
  followUpReason: z.string().trim().max(600),
  recommendedAction: z.string().trim().max(400),
  suggestedMessage: z.string().trim().max(1600),
  confidenceScore: score,
  evidenceMessageIds: z.array(idSchema).max(12),
  dataLimitations: boundedList,
});

export const customerAnalysis = customerAnalysisDraft.omit({
  recommendedCalendarDate: true, dateExpression: true, dateEvidenceId: true,
}).extend({
  recommendedFollowUpAt: isoTime.nullable(),
  followUpDateBasis: z.strictObject({
    kind: z.enum(["customer_expression", "estimated_window", "ai_suggestion"]),
    description: z.string().max(400),
    evidenceId: idSchema.nullable(),
    requiresConfirmation: z.boolean(),
  }).nullable(),
});

export type CustomerAnalysisDraft = z.infer<typeof customerAnalysisDraft>;
export type CustomerAnalysis = z.infer<typeof customerAnalysis>;
export const customerAnalysisResponseSchema = z.toJSONSchema(customerAnalysisDraft, {
  override: ({ jsonSchema }) => {
    // Enforce string length locally. The upstream schema uses the shared Responses subset.
    delete jsonSchema.minLength;
    delete jsonSchema.maxLength;
  },
});
delete customerAnalysisResponseSchema.$schema;

export function parseCustomerAnalysis(value: string) {
  try {
    const result = customerAnalysisDraft.safeParse(JSON.parse(value));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
