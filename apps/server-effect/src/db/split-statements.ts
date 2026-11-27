export const splitStatements = (source: string): ReadonlyArray<string> => {
  const statements: string[] = [];
  let statement = "";
  let inString = false;
  let inTrigger = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] ?? "";
    statement += character;

    if (inString) {
      if (character !== "'") continue;
      if (source[index + 1] === "'") {
        statement += "'";
        index += 1;
        continue;
      }
      inString = false;
      continue;
    }

    if (character === "'") {
      inString = true;
      continue;
    }

    if (character === "-" && source[index + 1] === "-") {
      const newline = source.indexOf("\n", index);
      index = newline === -1 ? source.length : newline;
      continue;
    }

    if (character !== ";") continue;

    const trimmed = statement.trim();
    if (trimmed.length === 0) {
      statement = "";
      continue;
    }

    if (inTrigger) {
      if (!/END\s*;$/i.test(trimmed)) continue;
      inTrigger = false;
      statements.push(trimmed);
      statement = "";
      continue;
    }

    if (!/^\s*CREATE\s+(TEMP\s+)?TRIGGER\b/i.test(trimmed)) {
      statements.push(trimmed);
      statement = "";
      continue;
    }

    inTrigger = true;
  }

  const rest = statement.trim();
  if (rest.length > 0) statements.push(rest);
  return statements;
};
