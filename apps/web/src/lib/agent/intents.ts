export type ParsedChatIntent =
  | { kind: 'clarify'; question: string }
  | { kind: 'set_quantity'; quantity: number }
  | { kind: 'remove_item'; query: string }
  | { kind: 'search' };

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  four: 4,
  char: 4,
  five: 5,
  paanch: 5,
};

/**
 * Classifies simple multi-turn edit and vague-greeting intents before calling
 * search_restaurants, so Genie handles "make it two", "remove the naan", and
 * one-question clarifications reliably.
 */
export function parseChatIntent(rawMessage: string): ParsedChatIntent {
  const text = rawMessage.trim().toLowerCase();

  // Remove item: "remove the naan", "drop the coke", "naan hata do"
  const removePrefix = text.match(/^(?:remove|delete|drop)\s+(?:the\s+)?([a-z0-9\s]{2,40})$/i);
  if (removePrefix?.[1]) {
    return { kind: 'remove_item', query: removePrefix[1].trim() };
  }
  const removeSuffix = text.match(/^([a-z0-9\s]{2,40})\s+(?:hata do|nikal do|remove kar do)$/i);
  if (removeSuffix?.[1]) {
    return { kind: 'remove_item', query: removeSuffix[1].trim() };
  }

  // Set quantity: "make it two", "make it 3", "quantity 2", "do kar do"
  const qtyMatch = text.match(
    /^(?:make it|change (?:quantity |qty )?to|set (?:quantity |qty )?to|quantity|qty)\s+(one|two|three|four|five|ek|do|teen|char|paanch|[1-9]|1[0-9]|20)\b/i,
  );
  if (qtyMatch?.[1]) {
    const token = qtyMatch[1].toLowerCase();
    const num = NUMBER_WORDS[token] ?? Number(token);
    if (Number.isInteger(num) && num >= 1 && num <= 20) {
      return { kind: 'set_quantity', quantity: num };
    }
  }

  // Vague greeting / no preference => ask ONE short clarifying question.
  if (
    /^(?:hi|hello|hey|namaste|sup|yo|help|order|order food|i'?m hungry|hungry|kuch mangwana hai)[!.?\s]*$/i.test(
      text,
    )
  ) {
    return {
      kind: 'clarify',
      question:
        'What are you craving or what is your budget today? (Your saved diet and allergies are applied automatically.)',
    };
  }

  return { kind: 'search' };
}
