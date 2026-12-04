import { randomInt } from "node:crypto"
import type { AiConfig, GenerationInput, VariantDraft, VariantType } from "../../contracts"
import { exampleInput } from "../../example"
import { addBusinessDays } from "../../customer/time"
import { declinedPurchase, supportsPurchase } from "../../customer/signals"
import type { AiProvider } from "../ai-provider"

function sample(choices: readonly string[]) {
  return choices[randomInt(choices.length)]
}

function displaySubject(input: GenerationInput) {
  return Array.from(input.description.trim().split(/[\n。！？；，]/u, 1)[0] || "这款产品").slice(0, 22).join("")
}

type MockDraft = Omit<VariantDraft, "variantType" | "complianceNotes">

function exampleDrafts(): Record<VariantType, MockDraft> {
  return {
    professional: {
      title: sample(["山野浅烘拼配｜风味与冲煮参考", "花果香取向的山野浅烘拼配"]),
      body: "山野拼配选用埃塞俄比亚与哥伦比亚的咖啡豆，采用浅烘焙，每袋 250 克。风味偏柑橘、白桃与茉莉，适合手冲和冰滴。\n\n挑豆时如果会先找柑橘一类的果香，或在意茉莉这样的花香，可以把它加入试豆清单。",
      hashtags: ["浅烘咖啡豆", "手冲咖啡", "花果香"],
      callToAction: "手冲和冰滴，你更常用哪一种？",
      styleNotes: "演示文案。先交代拼配、风味和冲煮方式，再给出选豆依据。",
    },
    natural: {
      title: sample(["想喝一杯带白桃与茉莉香的手冲", "挑豆的时候，留意白桃和茉莉"]),
      body: "翻到咖啡豆介绍里的「柑橘、白桃、茉莉」，就想把它留给周末的手冲。要是想喝冰的，这袋也适合做冰滴。\n\n山野这袋用埃塞俄比亚和哥伦比亚的豆子做浅烘拼配。平时挑豆总先找花香或果香的话，可以记下这几个风味词。",
      hashtags: ["周末手冲", "咖啡豆分享", "冰滴咖啡"],
      callToAction: "你选浅烘豆时，会先看果香还是花香？",
      styleNotes: "演示文案。从周末手冲的场景切入，用口味偏好引导交流。",
    },
    conversion: {
      title: sample(["爱喝花果香？选浅烘可以先看这三种风味", "想试花果香浅烘，先把口味选对"]),
      body: "挑浅烘时，更想喝到柑橘、白桃，还是茉莉香？如果这些正好是你喜欢的风味，可以看看山野拼配。\n\n一袋 250 克，豆子来自埃塞俄比亚和哥伦比亚，热手冲或冰滴都可以。先选自己最常用的冲煮方式，就可以把它列入下一次的选豆清单。",
      hashtags: ["浅烘选豆", "手冲豆推荐", "花果香咖啡"],
      callToAction: "留言说说你最想喝到哪种风味。",
      styleNotes: "演示文案。开头邀请读者对照自己的风味偏好，给出明确的下一步。",
    },
  }
}

function sampleDrafts(input: GenerationInput): Record<VariantType, MockDraft> {
  const subject = displaySubject(input)
  const audience = input.audience ? `如果你是${input.audience}，可以` : "有采购计划的话，可以"
  return {
    professional: {
      title: sample([`认识 ${subject}`, `${subject}｜选用时可以看这几项`, `${subject}的采购参考`]),
      body: sample([
        `了解${subject}时，可以从实际用途出发。先确定使用场景，再核对规格、包装和采购条件。\n\n如果是门店上架或企业采购，建议先列出预计用量和交付要求，便于按同一口径比较。`,
        `采购${subject}前，建议把用途、采购量和规格要求写到一起。\n\n有了明确的条件，新品选型时可以先问清实际规格，再判断是否适合当前的上架或使用计划。`,
      ]),
      hashtags: ["采购参考", "产品选型", "商务沟通"],
      callToAction: "可留言说明使用场景，方便进一步沟通。",
      styleNotes: "演示文案。先给出选型依据，适合正式介绍。",
    },
    natural: {
      title: sample(["挑东西前，我会先想这个问题", "选之前，先想想用在什么地方", "从一个具体的使用场景开始"]),
      body: sample([
        `如果最近在了解${subject}，试着先把它放进一个具体的日常场景。谁来用、在哪用、多久用一次？\n\n想清楚这几件小事，再去看包装、规格和介绍，会更容易挑到适合自己的方案。`,
        `挑${subject}的时候，可以从自己平时的习惯想起。会在哪儿用，手边已经有什么，最想解决哪件事？\n\n把这些想明白，翻产品介绍时就知道该看哪几项了。`,
      ]),
      hashtags: ["日常分享", "实用思路", "选购参考"],
      callToAction: "你最在意哪一点？可以在评论里说说。",
      styleNotes: "演示文案。以场景提问开头，语气像日常交流。",
    },
    conversion: {
      title: sample([`正在了解${subject}？先确定这三件事`, `${subject}怎么挑？从实际需求开始`, `有${subject}的采购计划？`]),
      body: sample([
        `${audience}先把用途、数量和期望到货时间写下来。\n\n有了这三项，就能按实际业务场景核对${subject}的可选规格，也更容易安排下一步。`,
        `想进一步了解${subject}，可以先发来用途和预计数量。\n\n如果有指定规格或时间，也可以一起提出来，方便一次问清可选项。`,
      ]),
      hashtags: ["采购沟通", "产品咨询", "需求对接"],
      callToAction: "发来你需要的用途和数量，继续沟通。",
      styleNotes: "演示文案。把咨询拆成低门槛的下一步。",
    },
  }
}

export function createMockProvider(config: AiConfig): AiProvider {
  return {
    config,
    visionCacheKey: null,
    async analyzeImage() {
      return {
        subject: "",
        scene: "",
        visibleText: [],
        visualElements: [],
        theme: "",
        marketingDetails: [],
        uncertainties: ["Mock 模式未发送或识别图片。"],
      }
    },
    async generate(input, _observations, types) {
      const demo = input.description === exampleInput.description
      const drafts = demo ? exampleDrafts() : sampleDrafts(input)
      return types.map((variantType) => ({
        variantType,
        ...drafts[variantType],
        complianceNotes: demo ? "虚构示例产品。风味、规格和产地仅用于演示。" : "演示模板。对外发布前请补充并核实商品信息。",
      }))
    },
    async analyzeCustomer(input) {
      const interactions = [...input.recent, ...input.olderHighlights].filter((entry) => entry.kind !== "sales");
      const reply = interactions.find((entry) => entry.kind === "customer" && (declinedPurchase(entry.body) || supportsPurchase(entry.body)));
      const declined = reply ? declinedPurchase(reply.body) : false;
      const interest = reply && supportsPurchase(reply.body) ? reply : undefined;
      const volume = Boolean(interest && /\d+\s*(?:件|台|套|箱|吨|支|个)|采购计划|预算/.test(interest.body));
      const source = interest ?? (declined ? reply : interactions[0]);
      const dateHint = interest?.dateHints.find((entry) => entry.date >= input.today) ?? (input.selectedChat ? interest?.dateHints[0] : undefined);
      const canSuggest = !input.profile.contactBlocked && (input.purpose === "wake_up" || (input.selectedChat ? Boolean(interest) : Boolean(interactions.length)));
      return {
        customerNeeds: interest ? [`客户提到「${interest.body.slice(0, 140)}」`] : [],
        purchaseIntentLevel: declined ? "low" : interest ? "medium" : "unknown",
        purchaseIntentScore: declined ? 20 : interest ? 63 : null,
        purchaseStage: declined ? "paused" : interest ? "evaluating" : "unknown",
        customerValueLevel: volume ? "medium" : "unknown",
        valueAssessmentType: volume ? "potential" : "insufficient_data",
        valueEvidence: volume && interest ? [interest.body.slice(0, 140)] : [],
        mainConcerns: declined ? ["客户近期表达了暂停或拒绝采购的意愿。"] : [],
        recommendedCalendarDate: canSuggest ? dateHint?.date ?? addBusinessDays(input.today, declined ? 14 : 2) : null,
        dateEvidenceId: canSuggest && dateHint && interest ? interest.id : null,
        dateExpression: canSuggest && dateHint ? dateHint.expression : null,
        followUpReason: input.profile.contactBlocked ? "尊重客户的联系限制。" : declined ? "客户暂时无需求，降低联系频率。" : input.purpose === "wake_up" ? "回顾最后一次有效互动，确认计划是否有更新。" : "依据最近一轮有效沟通确认下一步。",
        recommendedAction: canSuggest ? "由销售核对沟通记录并确认跟进日期。" : "补充资料或核对客户的联系状态。",
        suggestedMessage: canSuggest ? "您好，想确认之前聊到的安排现在是否还有需要我协助的地方？如果暂时不需要，等您方便时再联系就好。" : "",
        confidenceScore: source ? 55 : 12,
        evidenceMessageIds: source ? [source.id] : [],
        dataLimitations: ["Mock 演示分析。", "无真实订单数据。", ...(!source ? ["缺少客户回复或有效互动。"] : [])],
      };
    },
    async test() {
      // The application reports mock mode separately. No upstream request is sent.
    },
  }
}
