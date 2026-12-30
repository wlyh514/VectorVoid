/**
 * Lightweight in-place DOM reconciliation for static HTML string templates.
 *
 * Preserves existing DOM node identity (especially `<button>` and `<input>`
 * elements) across periodic UI refreshes so pointer interactions (`mousedown` ->
 * `mouseup` -> `click`), keyboard focus, `:hover`/`:active` states, and scroll
 * positions are never broken by full `innerHTML` teardown.
 */

const lastRenderedHtml = new WeakMap<HTMLElement, string>();
let templateEl: HTMLTemplateElement | null = null;

function parseHtml(html: string): DocumentFragment {
  if (!templateEl) {
    templateEl = document.createElement('template');
  }
  templateEl.innerHTML = html;
  return templateEl.content;
}

function getKey(node: Node | undefined | null): string | null {
  return node instanceof Element ? node.getAttribute('data-key') : null;
}

function syncElementAttributes(cur: Element, next: Element): boolean {
  let skippedLiveSync = false;
  // Remove attributes that no longer exist on next
  for (let i = cur.attributes.length - 1; i >= 0; i -= 1) {
    const attr = cur.attributes[i];
    if (attr && !next.hasAttribute(attr.name)) {
      cur.removeAttribute(attr.name);
    }
  }

  // Add or update changed attributes
  for (let i = 0; i < next.attributes.length; i += 1) {
    const attr = next.attributes[i];
    if (attr && cur.getAttribute(attr.name) !== attr.value) {
      cur.setAttribute(attr.name, attr.value);
    }
  }

  // Sync live form control properties that attributes alone don't update after user interaction
  if (cur instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    if (cur.type === 'checkbox' || cur.type === 'radio') {
      const nextChecked = next.hasAttribute('checked');
      if (cur.checked !== nextChecked) {
        cur.checked = nextChecked;
      }
    } else if (cur.type === 'range') {
      const nextVal = next.getAttribute('value') ?? '';
      if (!cur.matches(':active')) {
        if (cur.value !== nextVal) {
          cur.value = nextVal;
        }
      } else if (cur.value !== nextVal) {
        skippedLiveSync = true;
      }
    } else {
      const nextVal = next.getAttribute('value') ?? '';
      if (document.activeElement !== cur) {
        if (cur.value !== nextVal) {
          cur.value = nextVal;
        }
      } else if (cur.value !== nextVal) {
        skippedLiveSync = true;
      }
    }
  } else if (cur instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement) {
    if (document.activeElement !== cur) {
      if (cur.value !== next.value) {
        cur.value = next.value;
      }
    } else if (cur.value !== next.value) {
      skippedLiveSync = true;
    }
  }
  return skippedLiveSync;
}

function morphElement(cur: Element, next: Element): boolean {
  const attrSkipped = syncElementAttributes(cur, next);
  const childSkipped = morphChildren(cur, next);
  return attrSkipped || childSkipped;
}

function morphChildren(currentParent: Node, targetParent: Node): boolean {
  let skippedLiveSync = false;
  const targetNodes = Array.from(targetParent.childNodes);

  // Collect keys needed by the target children
  const targetKeys = new Set<string>();
  for (const node of targetNodes) {
    const k = getKey(node);
    if (k !== null) targetKeys.add(k);
  }

  // Remove keyed elements that are no longer present in target, and index surviving keyed elements
  const existingByKey = new Map<string, Element>();
  for (let i = currentParent.childNodes.length - 1; i >= 0; i -= 1) {
    const child = currentParent.childNodes[i];
    if (child instanceof Element) {
      const k = child.getAttribute('data-key');
      if (k !== null) {
        if (!targetKeys.has(k)) {
          child.remove();
        } else {
          existingByKey.set(k, child);
        }
      }
    }
  }

  for (let i = 0; i < targetNodes.length; i += 1) {
    const targetNode = targetNodes[i];
    if (!targetNode) continue;

    const targetKey = getKey(targetNode);
    if (targetKey !== null && targetNode instanceof Element) {
      const match = existingByKey.get(targetKey);
      if (match && match.tagName === targetNode.tagName) {
        // Drop any stray text nodes directly preceding `match` so `match` isn't detached/moved unnecessarily
        while (
          currentParent.childNodes[i] &&
          currentParent.childNodes[i] !== match &&
          currentParent.childNodes[i]?.nodeType === Node.TEXT_NODE
        ) {
          currentParent.childNodes[i]?.remove();
        }
        const curAtI = currentParent.childNodes[i] ?? null;
        if (match !== curAtI) {
          currentParent.insertBefore(match, curAtI);
        }
        if (morphElement(match, targetNode)) skippedLiveSync = true;
      } else {
        currentParent.insertBefore(targetNode, currentParent.childNodes[i] ?? null);
      }
      continue;
    }

    const cur = currentParent.childNodes[i];
    if (cur) {
      if (cur.nodeType === Node.TEXT_NODE && targetNode.nodeType === Node.TEXT_NODE) {
        if (cur.nodeValue !== targetNode.nodeValue) {
          cur.nodeValue = targetNode.nodeValue;
        }
        continue;
      }

      if (cur instanceof Element && targetNode instanceof Element) {
        const curKey = cur.getAttribute('data-key');
        if (cur.tagName === targetNode.tagName && (curKey === null || !targetKeys.has(curKey))) {
          if (morphElement(cur, targetNode)) skippedLiveSync = true;
          continue;
        }
      }
    }

    currentParent.insertBefore(targetNode, cur ?? null);
  }

  while (currentParent.childNodes.length > targetNodes.length) {
    currentParent.lastChild?.remove();
  }
  return skippedLiveSync;
}

/**
 * Reconciles `container`'s DOM subtree to match `html` in-place.
 * Returns `true` if the DOM was inspected/patched, or `false` if skipped as identical.
 */
export function patchHtml(container: HTMLElement, html: string): boolean {
  if (lastRenderedHtml.get(container) === html && (container.firstChild !== null || html.length === 0)) {
    return false;
  }
  const fragment = parseHtml(html);
  const skippedLiveSync = morphChildren(container, fragment);
  if (skippedLiveSync) {
    lastRenderedHtml.delete(container);
  } else {
    lastRenderedHtml.set(container, html);
  }
  return true;
}
