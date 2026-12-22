// Match whole names, including spaces, without matching email addresses or file paths.
export function roomRecipients(bots, text) {
  const candidates = [...bots].sort((a, b) => b.name.length - a.name.length);
  const found = new Set();
  for (const match of text.matchAll(/(?:^|\s)@/gu)) {
    const rest = text.slice(match.index + match[0].length);
    const bot = candidates.find(
      ({ name }) =>
        rest.startsWith(name) &&
        /^(?:$|[\s,，。:：!！?？、])/u.test(rest.slice(name.length)),
    );
    if (bot) found.add(bot);
  }
  return found.size ? [...found] : [bots[0]];
}
