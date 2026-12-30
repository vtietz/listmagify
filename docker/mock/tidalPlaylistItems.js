/** Request checks and positioning for the TIDAL playlist items endpoints. */

function getSourceItemIds(payload) {
  return payload
    .map((entry) => entry?.meta?.itemId)
    .filter((itemId) => typeof itemId === 'string');
}

function buildMovedEntries(currentEntries, sourceItemIds) {
  const entryByItemId = new Map(currentEntries.map((entry) => [entry.itemId, entry]));
  const movedEntries = [];

  for (const itemId of sourceItemIds) {
    const entry = entryByItemId.get(itemId);
    if (!entry) {
      return { error: `Unknown itemId: ${itemId}` };
    }

    movedEntries.push(entry);
  }

  return { movedEntries };
}

function resolveInsertIndex(remainingEntries, positionBefore) {
  if (typeof positionBefore !== 'string' || positionBefore.length === 0) {
    return { insertIndex: remainingEntries.length };
  }

  const anchorIndex = remainingEntries.findIndex((entry) => entry.itemId === positionBefore);
  if (anchorIndex < 0) {
    return { error: `Invalid positionBefore anchor: ${positionBefore}` };
  }

  return { insertIndex: anchorIndex };
}

/** Returns what the real API would reject about a playlist items request, or null. */
function findInvalidItemsRequest(body, maxItems) {
  if (!Array.isArray(body?.data) || body.data.length < 1 || body.data.length > maxItems) {
    return `data must hold 1 to ${maxItems} items`;
  }
  const positionBefore = body.meta?.positionBefore;
  if (body.meta && 'positionBefore' in body.meta && (typeof positionBefore !== 'string' || !positionBefore)) {
    return 'positionBefore must be a non-empty string';
  }
  return null;
}

module.exports = { buildMovedEntries, findInvalidItemsRequest, getSourceItemIds, resolveInsertIndex };
