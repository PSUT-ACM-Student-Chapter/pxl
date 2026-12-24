"use client";

import { useRef, type ReactNode } from "react";
import { Badge } from "./Badge";
import { Button, ButtonLink } from "./Button";
import { usePopover } from "./usePopover";

export type PettingZooToyMode = "none" | "ball" | "laser" | "wand" | "snow";

export interface PettingZooPet {
  id: string;
  name: string;
  tagline: string;
  accent: string;
  icon: ReactNode;
  rare?: boolean;
}

export interface PettingZooExtraAction {
  label: string;
  icon: ReactNode;
  active?: boolean;
  title?: string;
  onClick: () => void;
}

export interface PettingZooProps {
  /** Whether companions are awake/enabled. */
  enabled: boolean;
  /** Selectable animals shown in the Petting Zoo roster. */
  pets: readonly PettingZooPet[];
  /** Currently selected pet ID, or "auto" for gentle mix mode. */
  selectedPetId: string;
  /** Called when the user selects a specific pet or "auto". */
  onSelectPet: (id: string) => void;
  /** Active interactive toy mode. */
  activeToy: PettingZooToyMode;
  /** Active ball variant label/icon hint. */
  ballKind: "yarn" | "bell_ball";
  onToggleBall: () => void;
  onToggleLaser: () => void;
  onToggleWand: () => void;
  onToggleSnow: () => void;
  onClearToy: () => void;
  onFeedTreat: () => void;
  treatIcon: ReactNode;
  /** Compact face/icon shown inside the collapsed corner pill. */
  activePetIcon: ReactNode;
  /** Short label shown inside the collapsed corner pill (e.g. "Luna", "Mix", "Pets off"). */
  activePetLabel: string;
  /** Toggle companions awake / napping. */
  onToggleEnabled: () => void;
  /** Optional secondary action (e.g. IDE Rubber Duck Debugger). */
  extraAction?: PettingZooExtraAction;
  /** Optional shop/wardrobe link (e.g. Arena /shop). */
  shopHref?: string;
  shopLabel?: string;
  /** Fixed corner positioning classes tailored to each app's footer/status bar. */
  positionClassName?: string;
}

/**
 * Unified Calm Retro "Petting Zoo" corner control shared by PXL Arena and PXL IDE.
 * Replaces floating toy strips with one neat corner pill that opens a clean animal
 * picker, toys & treats drawer, and sleep/wake controls.
 */
export function PettingZoo({
  enabled,
  pets,
  selectedPetId,
  onSelectPet,
  activeToy,
  ballKind,
  onToggleBall,
  onToggleLaser,
  onToggleWand,
  onToggleSnow,
  onClearToy,
  onFeedTreat,
  treatIcon,
  activePetIcon,
  activePetLabel,
  onToggleEnabled,
  extraAction,
  shopHref,
  shopLabel = "Cat Shop",
  positionClassName = "right-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-3",
}: PettingZooProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { open, box, panel, id, toggle, close } = usePopover({ arrows: false, triggerRef });

  const activeToyBadge =
    activeToy === "ball"
      ? ballKind === "bell_ball"
        ? "🔔 Ball"
        : "🧶 Yarn"
      : activeToy === "laser"
        ? "🔴 Laser"
        : activeToy === "wand"
          ? "🪶 Wand"
          : activeToy === "snow"
            ? "❄️ Snow"
            : null;

  return (
    <div ref={box} className={`fixed z-30 flex flex-col items-end ${positionClassName}`}>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Petting Zoo"
          className="mb-2 flex max-h-[calc(100dvh-6rem)] w-[304px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[2px] border-2 border-line bg-panel text-ink shadow-[var(--shadow-pixel)]"
        >
          {/* Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line-soft bg-panel px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-pixel text-[9px] tracking-[0.06em] text-title">
                🐾 PETTING ZOO
              </span>
              <Badge tone={enabled ? "success" : "neutral"} size="sm">
                {enabled ? "Awake" : "Napping"}
              </Badge>
            </div>
            <Button
              size="icon"
              variant="ghost"
              onClick={close}
              aria-label="Close Petting Zoo"
              className="text-xs"
            >
              ✕
            </Button>
          </header>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-surface p-3">
            {/* Pet selector */}
            <section aria-label="Pick your pet" className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[10px] font-bold tracking-wider text-ink/60 uppercase">
                  Pick your pet
                </p>
                <span className="font-mono text-[10px] text-ink/55">
                  {selectedPetId === "auto" ? "Gentle mix" : "Stays with you"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {pets.map((pet) => {
                  const selected = enabled && selectedPetId === pet.id;
                  return (
                    <button
                      key={pet.id}
                      type="button"
                      onClick={() => onSelectPet(pet.id)}
                      aria-pressed={selected}
                      title={`${pet.name} — ${pet.tagline}`}
                      className={`group flex min-h-10 cursor-pointer items-center gap-2 rounded-[2px] border-[1.5px] px-2 py-1.5 text-left transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-amber ${
                        selected
                          ? "border-acm bg-sky/55 text-title shadow-[var(--shadow-pixel-sm)]"
                          : "border-line-soft bg-panel text-ink hover:border-line/60 hover:bg-subtle"
                      }`}
                    >
                      <span className="shrink-0">{pet.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 truncate font-mono text-[11px] font-bold leading-tight text-title">
                          <span
                            aria-hidden
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: pet.accent }}
                          />
                          <span className="truncate">{pet.name}</span>
                        </span>
                        <span className="block truncate font-mono text-[9px] text-ink/60">
                          {pet.rare ? "★ Rare" : selected ? "Active" : "Select"}
                        </span>
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => onSelectPet("auto")}
                  aria-pressed={enabled && selectedPetId === "auto"}
                  title="Let any unlocked pet visit one at a time"
                  className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-[2px] border-[1.5px] px-2 py-1.5 text-left transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-amber ${
                    enabled && selectedPetId === "auto"
                      ? "border-acm bg-sky/55 text-title shadow-[var(--shadow-pixel-sm)]"
                      : "border-line-soft bg-panel text-ink hover:border-line/60 hover:bg-subtle"
                  }`}
                >
                  <span
                    aria-hidden
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-[2px] border border-line/25 bg-surface text-sm"
                  >
                    🎲
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[11px] font-bold leading-tight text-title">
                      Mix
                    </span>
                    <span className="block truncate font-mono text-[9px] text-ink/60">
                      {enabled && selectedPetId === "auto" ? "Active" : "Any pet"}
                    </span>
                  </span>
                </button>
              </div>
            </section>

            {/* Toys & Treats */}
            <section aria-label="Toys and treats" className="space-y-1.5 border-t border-line-soft/70 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[10px] font-bold tracking-wider text-ink/60 uppercase">
                  Play &amp; treat
                </p>
                {activeToy !== "none" && (
                  <button
                    type="button"
                    onClick={onClearToy}
                    className="cursor-pointer rounded-[2px] px-1 py-0.5 font-mono text-[10px] font-semibold text-acm pointer-coarse:min-h-11 hover:underline focus-visible:outline-2 focus-visible:outline-amber"
                  >
                    Put away (Esc)
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant={activeToy === "ball" ? "selected" : "secondary"}
                  fullWidth
                  onClick={() => {
                    onToggleBall();
                    if (activeToy !== "ball") close();
                  }}
                  aria-pressed={activeToy === "ball"}
                  title={activeToy === "ball" ? "Put ball away" : "Toss a bouncing yarn or bell ball"}
                >
                  <span aria-hidden>{ballKind === "bell_ball" ? "🔔" : "🧶"}</span>
                  <span>Ball</span>
                </Button>

                <Button
                  size="sm"
                  variant={activeToy === "laser" ? "selected" : "secondary"}
                  fullWidth
                  onClick={() => {
                    onToggleLaser();
                    if (activeToy !== "laser") close();
                  }}
                  aria-pressed={activeToy === "laser"}
                  title={activeToy === "laser" ? "Turn off laser pointer" : "Guide your pet with a laser dot"}
                >
                  <span aria-hidden>🔴</span>
                  <span>Laser</span>
                </Button>

                <Button
                  size="sm"
                  variant={activeToy === "wand" ? "selected" : "secondary"}
                  fullWidth
                  onClick={() => {
                    onToggleWand();
                    if (activeToy !== "wand") close();
                  }}
                  aria-pressed={activeToy === "wand"}
                  title={activeToy === "wand" ? "Put feather wand away" : "Wave a feather wand"}
                >
                  <span aria-hidden>🪶</span>
                  <span>Wand</span>
                </Button>

                <Button
                  size="sm"
                  variant={activeToy === "snow" ? "selected" : "secondary"}
                  fullWidth
                  onClick={() => {
                    onToggleSnow();
                    if (activeToy !== "snow") close();
                  }}
                  aria-pressed={activeToy === "snow"}
                  title={activeToy === "snow" ? "Stop snow flurry" : "Let your pet chase falling snow"}
                >
                  <span aria-hidden>❄️</span>
                  <span>Snow</span>
                </Button>
              </div>

              <div className={extraAction ? "grid grid-cols-2 gap-1.5" : ""}>
                <Button
                  size="sm"
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    onFeedTreat();
                    close();
                  }}
                  title="Give a treat"
                >
                  <span className="inline-flex" aria-hidden>
                    {treatIcon}
                  </span>
                  <span>{extraAction ? "Treat" : "Give Treat"}</span>
                </Button>

                {extraAction && (
                  <Button
                    size="sm"
                    variant={extraAction.active ? "selected" : "secondary"}
                    fullWidth
                    onClick={() => {
                      extraAction.onClick();
                      close();
                    }}
                    title={extraAction.title}
                  >
                    <span aria-hidden>{extraAction.icon}</span>
                    <span>{extraAction.label}</span>
                  </Button>
                )}
              </div>
            </section>
          </div>

          {/* Footer */}
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line-soft bg-panel px-3 py-2">
            {shopHref ? (
              <ButtonLink href={shopHref} variant="ghost" size="sm" onClick={close}>
                🛍 {shopLabel}
              </ButtonLink>
            ) : (
              <span className="font-mono text-[10px] text-ink/55">Click pet to purr</span>
            )}
            <Button
              size="sm"
              variant={enabled ? "ghost" : "primary"}
              onClick={() => {
                onToggleEnabled();
                if (enabled) close();
              }}
            >
              {enabled ? "Send to nap" : "Wake up 🐾"}
            </Button>
          </footer>
        </div>
      )}

      {/* Corner pill bar */}
      <div className="flex items-center gap-1.5">
        {enabled && activeToyBadge && (
          <Button
            size="sm"
            variant="selected"
            onClick={onClearToy}
            title="Put active toy away (Esc)"
            className="px-2 py-1 text-[11px]"
          >
            <span>{activeToyBadge}</span>
            <span className="text-[10px] opacity-75">✕</span>
          </Button>
        )}

        <Button
          ref={triggerRef}
          size="sm"
          variant={open ? "selected" : "secondary"}
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={enabled ? `Petting Zoo — ${activePetLabel}` : "Petting Zoo (pets napping)"}
          title="Open Petting Zoo — pick your pet & toys"
          className={`gap-1.5 bg-panel/95 px-2.5 py-1 text-[11px] ${
            !enabled ? "opacity-80 hover:opacity-100" : ""
          }`}
        >
          <span className="inline-flex shrink-0 items-center">{activePetIcon}</span>
          <span className="max-w-[84px] truncate">{activePetLabel}</span>
          <span aria-hidden className="text-[9px] opacity-65">
            {open ? "▾" : "▴"}
          </span>
        </Button>
      </div>
    </div>
  );
}
