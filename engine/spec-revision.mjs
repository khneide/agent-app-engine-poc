function scanMarkdown(markdown) {
  const headings = [];
  let fence;
  let hasFences = false;
  for (const { 0: line, 1: body, index: start } of markdown.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(body);
    if (fence) {
      if (marker?.[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) {
      fence = marker[1];
      hasFences = true;
      continue;
    }
    const atx = /^( {0,3})(#{1,6})(?:[^\S\r\n]+(.*)|$)/.exec(body);
    if (atx) {
      const [, indent, hashes, text = ""] = atx;
      const title = text.replace(/[ \t]+#+[ \t]*$/, "").trim();
      headings.push({ level: hashes.length, title, indent, start, bodyStart: start + line.length });
    } else if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(body)) {
      // An underline can introduce a heading even without a leading '#'.
      headings.push({ level: 0, title: "", start });
    }
  }
  return { headings, hasFences, openFence: fence !== undefined };
}

function sectionBounds(headings, title, length) {
  const matching = headings.filter(heading => !heading.indent && heading.level === 2
    && heading.title.toLowerCase() === title.toLowerCase());
  if (matching.length !== 1) throw new Error(`The base spec needs one ## ${title} section. Submit a complete spec for this revision.`);
  const [section] = matching;
  const end = headings.find(heading => heading.start > section.start && !heading.indent && [1, 2].includes(heading.level))?.start ?? length;
  return { ...section, end };
}

function requirementName(title) {
  return title.replace(/^Requirement:\s*/i, "").toLowerCase().replace(/\s+/g, " ");
}

export function appendSpecRequirements(baseBytes, { requirements, purpose }) {
  const base = baseBytes.toString("utf8");
  if (!baseBytes.equals(Buffer.from(base))) throw new Error("The base spec is not valid UTF-8. Submit a complete spec for this revision.");
  const baseLayout = scanMarkdown(base);
  if (baseLayout.openFence) throw new Error("The base spec has an unclosed code fence. Submit a complete spec for this revision.");
  const section = sectionBounds(baseLayout.headings, "Requirements", base.length);
  const names = new Set(baseLayout.headings.filter(heading => !heading.indent && heading.level === 3
    && heading.start >= section.bodyStart && heading.start < section.end).map(heading => requirementName(heading.title)));

  const fragment = requirements.trim();
  const added = scanMarkdown(fragment);
  const onlyRequirementBlocks = added.headings.every(({ level, title, indent }) => !indent
    && ((level === 3 && /^Requirement:\s*\S/.test(title)) || (level === 4 && /^Scenario:\s*\S/.test(title))));
  if (added.openFence || !/^###[ \t]+Requirement:[ \t]*\S/.test(fragment) || !onlyRequirementBlocks) {
    throw new Error("appendToBase.requirements must start with a ### Requirement: heading and contain only new requirement and scenario blocks with closed code fences.");
  }
  for (const { title, level } of added.headings) {
    if (level !== 3) continue;
    const name = requirementName(title);
    if (names.has(name)) throw new Error(`appendToBase.requirements repeats the requirement ${JSON.stringify(title)}. Give new requirements distinct names or submit a complete spec to edit an existing requirement.`);
    names.add(name);
  }

  const newline = /\r\n?|\n/.exec(base)?.[0] ?? "\n";
  const before = base.slice(0, section.end);
  const padding = before.endsWith(newline.repeat(2)) ? "" : before.endsWith(newline) ? newline : newline.repeat(2);
  const insertion = `${padding}${fragment}${newline}${section.end < base.length ? newline : ""}`;
  const edits = [{ start: section.end, end: section.end, text: insertion }];
  if (purpose !== undefined) {
    const text = purpose.trim();
    const layout = scanMarkdown(text);
    if (!text || layout.headings.length || layout.hasFences) {
      throw new Error("appendToBase.purpose must contain replacement Purpose prose without headings or code fences.");
    }
    const section = sectionBounds(baseLayout.headings, "Purpose", base.length);
    edits.push({ start: section.bodyStart, end: section.end, text: `${newline}${text}${newline}${newline}` });
  }

  let revised = base;
  for (const { start, end, text } of edits.sort((left, right) => right.start - left.start)) {
    revised = revised.slice(0, start) + text + revised.slice(end);
  }
  return Buffer.from(revised);
}
