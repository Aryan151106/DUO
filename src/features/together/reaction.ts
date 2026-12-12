export function createReaction(emoji: string) {
  return { id: crypto.randomUUID(), emoji, x: 20 + Math.random() * 60 };
}
