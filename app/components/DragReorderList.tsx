"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";

export default function DragReorderList<T>({
  items,
  getKey,
  getLabel,
  onReorder,
  disabled,
  label,
  listClassName,
  itemClassName,
  renderItem,
}: {
  items: T[];
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  onReorder: (items: T[]) => void | Promise<void>;
  disabled: boolean;
  label: string;
  listClassName?: string;
  itemClassName?: string;
  renderItem?: (item: T, index: number, dragHandle: ReactNode) => ReactNode;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const originalItemsRef = useRef(items);
  const displayItemsRef = useRef(items);
  const sourceIndexRef = useRef<number | null>(null);
  const [displayItems, setDisplayItems] = useState(items);
  const [sourceIndex, setSourceIndex] = useState<number | null>(null);
  const [targetIndex, setTargetIndex] = useState<number | null>(null);

  useEffect(() => {
    originalItemsRef.current = items;
    displayItemsRef.current = items;
    setDisplayItems(items);
  }, [items]);

  function startDrag(index: number, event: PointerEvent<HTMLButtonElement>) {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const startingItems = [...items];
    originalItemsRef.current = startingItems;
    displayItemsRef.current = startingItems;
    sourceIndexRef.current = index;
    setDisplayItems(startingItems);
    setSourceIndex(index);
    setTargetIndex(index);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateTarget(event: PointerEvent<HTMLOListElement>) {
    const list = listRef.current;
    if (sourceIndexRef.current === null || !list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-order-index]")];
    if (!rows.length) return;

    let nextIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    rows.forEach((row, index) => {
      const bounds = row.getBoundingClientRect();
      const distance = (bounds.left + bounds.width / 2 - event.clientX) ** 2
        + (bounds.top + bounds.height / 2 - event.clientY) ** 2;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nextIndex = index;
      }
    });

    const currentIndex = sourceIndexRef.current;
    if (currentIndex !== nextIndex) {
      const reordered = [...displayItemsRef.current];
      const [moved] = reordered.splice(currentIndex, 1);
      reordered.splice(nextIndex, 0, moved);
      displayItemsRef.current = reordered;
      sourceIndexRef.current = nextIndex;
      setDisplayItems(reordered);
      setSourceIndex(nextIndex);
    }
    setTargetIndex(nextIndex);

    const listBounds = list.getBoundingClientRect();
    if (event.clientY < listBounds.top + 32) list.scrollTop -= 12;
    else if (event.clientY > listBounds.bottom - 32) list.scrollTop += 12;
  }

  function resetDrag() {
    sourceIndexRef.current = null;
    setSourceIndex(null);
    setTargetIndex(null);
  }

  async function finishDrag() {
    if (sourceIndexRef.current === null) return;
    const original = originalItemsRef.current;
    const reordered = displayItemsRef.current;
    const changed = reordered.some((item, index) => getKey(item) !== getKey(original[index]));
    resetDrag();
    if (!changed) return;
    try {
      await onReorder(reordered);
    } catch {
      displayItemsRef.current = original;
      setDisplayItems(original);
    }
  }

  function cancelDrag() {
    if (sourceIndexRef.current === null) return;
    displayItemsRef.current = originalItemsRef.current;
    setDisplayItems(originalItemsRef.current);
    resetDrag();
  }

  async function moveWithKeyboard(index: number, direction: -1 | 1) {
    if (disabled) return;
    const original = displayItemsRef.current;
    const destination = index + direction;
    if (destination < 0 || destination >= original.length) return;
    const reordered = [...original];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(destination, 0, moved);
    displayItemsRef.current = reordered;
    setDisplayItems(reordered);
    try {
      await onReorder(reordered);
    } catch {
      displayItemsRef.current = original;
      setDisplayItems(original);
    }
  }

  return (
    <ol
      ref={listRef}
      aria-label={label}
      onPointerMove={updateTarget}
      onPointerUp={() => { void finishDrag(); }}
      onPointerCancel={cancelDrag}
      className={listClassName ?? "max-h-80 divide-y divide-slate-800 overflow-y-auto overscroll-contain"}
      style={{ WebkitOverflowScrolling: "touch" }}
    >
      {displayItems.map((item, index) => {
        const dragHandle = (
          <button
            type="button"
            aria-label={`Drag to reorder ${getLabel(item)}; use up and down arrow keys to move`}
            disabled={disabled}
            onPointerDown={(event) => startDrag(index, event)}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                void moveWithKeyboard(index, -1);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                void moveWithKeyboard(index, 1);
              }
            }}
            className="flex min-h-12 min-w-12 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-lg border border-slate-700 text-slate-300 active:cursor-grabbing disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="h-5 w-5">
              <circle cx="8" cy="5" r="1.5" /><circle cx="16" cy="5" r="1.5" />
              <circle cx="8" cy="12" r="1.5" /><circle cx="16" cy="12" r="1.5" />
              <circle cx="8" cy="19" r="1.5" /><circle cx="16" cy="19" r="1.5" />
            </svg>
          </button>
        );
        return (
          <li
            key={getKey(item)}
            data-order-index={index}
            className={`${itemClassName ?? "flex min-w-0 items-center gap-3 py-2 first:pt-0 last:pb-0"} transition-[transform,background-color,box-shadow] duration-150 ${sourceIndex === index ? "relative z-10 scale-[1.01] rounded-lg bg-slate-800 shadow-lg ring-1 ring-cyan-400/70" : ""} ${targetIndex === index && sourceIndex !== null && sourceIndex !== index ? "border-t-2 border-cyan-400" : ""}`}
          >
            {renderItem
              ? renderItem(item, index, dragHandle)
              : (
                <>
                  <span className="w-8 shrink-0 text-center text-sm tabular-nums text-slate-500">{index + 1}</span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-slate-200">{getLabel(item)}</span>
                  {dragHandle}
                </>
              )}
          </li>
        );
      })}
    </ol>
  );
}
