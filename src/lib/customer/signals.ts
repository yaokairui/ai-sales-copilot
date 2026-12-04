export function refusesContact(body: string) {
  return /(?:不要再|别再|不用再|不需要再|不想再|不希望再|请勿|不要|停止|拒绝|别)(?:(?:给我|跟我|和我|向我|对我|给我们)\s*)?(?:联系|发送?消息|发信息|打电话|推销|打扰|发广告)|(?:以后|今后|后续|之后)(?:就)?(?:不用|不必|无需)(?:再)?(?:联系|打扰|发消息)|(?:把|将)(?:我|我们)(?:从|移出|移除)[^。！？\n]{0,24}(?:联系名单|通讯录|营销名单)|\b(?:(?:do not|don't|stop)\s+(?:contact(?:ing)?|messag(?:e|ing)|call(?:ing)?)\s+me|unsubscribe(?:\s+me)?|remove\s+me\s+from)\b/iu.test(body);
}

export function declinedPurchase(body: string) {
  return /(?:暂时|目前|现在|近期|已经|今年)?(?:不考虑|不需要|不打算|不计划|不会|先不|不想|暂不|不再|不用|暂缓|不)(?:再)?(?:采购|购买|买|下单|进货|订购|续订|合作)|(?:暂时|目前|近期)(?:先)?不需要(?:了|[。！!，,]|$)|不买了|不采购了|取消采购|项目取消|(?:暂时|目前|现在)?(?:暂无需求|没有需求|没需求|无采购需求)|no longer interested|not interested/iu.test(body);
}

export function canceledFollowUp(body: string) {
  return declinedPurchase(body)
    || /(?:不用|不必|不需要|别|停止)(?:再)?(?:发|准备|寄)(?:给我)?[^。！？\n]{0,12}(?:报价|样品|合同)|(?:取消|撤回)(?:了)?(?:上次|之前|原来|原定)?(?:的)?(?:报价|预约|拜访|样品|跟进)/u.test(body);
}

export function supportsPurchase(body: string) {
  return !declinedPurchase(body) && /采购|询价|报价|订购|下单|样品|交货|起订|预算|订货|进货|订单|purchase|pricing|quotation|order/iu.test(body);
}

export function supportsHighIntent(body: string) {
  return !declinedPurchase(body) && /(?:采购|订购|下单|订货|进货)[^。！？\n]{0,20}(?:\d|计划|安排|确认|合同)|(?:计划|打算|准备|决定|预计|确定|确认|需要|申请|想要|明天|后天|下周|下月(?:个)?|月底)[^。！？\n]{0,15}(?:采购|订购|下单|订货|进货)|(?:确认|商定|安排)[^。！？\n]{0,16}(?:交货|到货|起订|报价单|付款)|\b(?:ready to order|plan to purchase|would like to order)\b/iu.test(body);
}
