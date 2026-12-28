import { FIRST_BATCH_NODES, MAX_CHARACTERS_PER_REQUEST, MAX_REQUESTS_PER_PAGE_TASK, NODES_PER_REQUEST } from "./constants";
import type { PageNode } from "./types";

export interface TranslationBatchPlan {
  batches: PageNode[][];
  accepted: PageNode[];
  overflow: PageNode[];
}

// Keep sentence/word boundaries when possible and never split a surrogate pair.
export function splitText(text: string): string[] {
  const parts: string[] = [];
  while (text.length > MAX_CHARACTERS_PER_REQUEST) {
    const prefix = text.slice(0, MAX_CHARACTERS_PER_REQUEST);
    const floor = Math.floor(prefix.length / 2);
    let boundary = 0;
    let space = 0;
    for (let i = prefix.length - 1; i >= floor; i--) {
      if (/[。！？\n]/.test(prefix[i]) || (/[.!?]/.test(prefix[i]) && /\s/.test(text[i + 1]))) {
        boundary = i + 1;
        while (boundary < prefix.length && /\s/.test(text[boundary])) boundary++;
        break;
      }
      if (!space && /\s/.test(prefix[i])) space = i + 1;
    }
    let end = boundary || space || prefix.length;
    if (/[\uD800-\uDBFF]/.test(prefix[end - 1])) end--;
    parts.push(text.slice(0, end));
    text = text.slice(end);
  }
  parts.push(text);
  return parts;
}

export function planTranslationBatches(
  nodes: PageNode[],
  maxRequests = MAX_REQUESTS_PER_PAGE_TASK
): TranslationBatchPlan {
  const batches: PageNode[][] = [];
  let current: PageNode[] = [];
  let currentCharacters = 0;
  let acceptedCount = 0;

  const flush = () => {
    if (!current.length || batches.length >= maxRequests) return;
    batches.push(current);
    acceptedCount += current.length;
    current = [];
    currentCharacters = 0;
  };

  for (const node of nodes) {
    const nodeLimit = batches.length === 0 ? FIRST_BATCH_NODES : NODES_PER_REQUEST;
    const exceedsNodeLimit = current.length >= nodeLimit;
    const exceedsCharacterLimit = current.length > 0 && currentCharacters + node.text.length > MAX_CHARACTERS_PER_REQUEST;
    if (exceedsNodeLimit || exceedsCharacterLimit) flush();
    if (batches.length >= maxRequests) break;
    current.push(node);
    currentCharacters += node.text.length;
  }
  flush();

  return {
    batches,
    accepted: nodes.slice(0, acceptedCount),
    overflow: nodes.slice(acceptedCount)
  };
}
