import type { Metadata } from "next";
import Link from "next/link";
import { FeatureUnavailable } from "@/components/FeatureGate";
import { Handle } from "@/components/Handle";
import { Pxl } from "@/components/Pxl";
import { COACHING_TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireMember } from "@/lib/auth";
import { type TraineePulse, traineePulses } from "@/lib/coach-pulse";
import { canTakePart, coachRow, isActiveCoach, isManager, MAX_CAPACITY, myCoach, myTrainees, offersFor, openCoaches, poolEntry, poolFor, renewalQuestions, sentOffers } from "@/lib/coaching";
import { checkFeature } from "@/lib/policy";
import { signed } from "@/lib/rating-moves";
import { ConfirmSubmit } from "../training/forms";
import { answerRenewalAction, declineOfferAction, endPairAction, leavePoolAction, starAction, stopCoachingAction, withdrawOfferAction } from "./actions";
import { AcceptOffer, OfferForm, PoolForm, VolunteerForm } from "./forms";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const TABS = ["trainee", "coach"] as const;
type Tab = (typeof TABS)[number];

/**
 * Coaching for the signed-in member: getting a coach, and coaching others
 * (you can do both). ?tab=trainee|coach; coaches land on their side.
 */
export default async function CoachPage({ searchParams }: PageProps<"/coach">) {
  const me = await requireMember();
  const gate = await checkFeature("coaching");
  if (!gate.visible) return <FeatureUnavailable title="1:1 Coaching" decision={gate} />;
  const [row, manager, coach, pool, questions] = await Promise.all([coachRow(me.id), isManager(me), myCoach(me.id), poolEntry(me.id), renewalQuestions(me.id)]);
  const volunteered = Boolean(row && !row.leftAt);
  const asked = (await searchParams).tab;
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : volunteered ? "coach" : "trainee";
  const coaching = tab === "coach" && isActiveCoach(row);
  const [coachesOpen, offers, poolSeen, sent, trainees] = await Promise.all([
    tab === "trainee" && pool ? openCoaches(me.id) : [],
    tab === "trainee" && pool ? offersFor(me.id) : [],
    coaching ? poolFor(me.id) : [],
    coaching ? sentOffers(me.id) : new Map<string, string>(),
    coaching ? myTrainees(me.id) : [],
  ]);
  const pulses: Map<string, TraineePulse> = coaching
    ? await traineePulses(trainees.map((t) => t.traineeId).filter((id): id is string => Boolean(id)))
    : new Map();
  const freeSlots = row ? row.capacity - trainees.length : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">COACHING</h1>
            <p className="font-term text-xl text-acm-dark">&gt; get a coach who picks your problems and watches your progress, or be one.</p>
          </div>
        </div>
        {manager && <Link href="/coach/manage" className="btn btn-ghost">COACHING PANEL ▶</Link>}
      </div>

      {questions.length > 0 && (
        <Window title="NEW_SEMESTER.EXE">
          <ul className="divide-y-2 divide-ink/10">
            {questions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  Keep coaching together this semester? {q.side === "coach" ? "Your trainee" : "Your coach"}:{" "}
                  {q.handle ? <Handle handle={q.handle} rating={q.rating} /> : "deleted member"}
                </span>
                <form action={answerRenewalAction}>
                  <input type="hidden" name="pair" value={q.id} />
                  <input type="hidden" name="answer" value="keep" />
                  <button className="chip">KEEP</button>
                </form>
                <form action={answerRenewalAction}>
                  <input type="hidden" name="pair" value={q.id} />
                  <input type="hidden" name="answer" value="end" />
                  <ConfirmSubmit message={q.side === "coach" ? `Stop coaching ${q.handle ?? "them"}? They go back to the pool.` : "Stop being coached? You go back to the pool."}>END</ConfirmSubmit>
                </form>
              </li>
            ))}
          </ul>
        </Window>
      )}

      <Tabs
        label="Coaching"
        tabs={[
          { href: "/coach?tab=trainee", ...COACHING_TABS.trainee, current: tab === "trainee" },
          { href: "/coach?tab=coach", ...COACHING_TABS.coach, current: tab === "coach" },
        ]}
      />

      {tab === "trainee" && (
        <div className="space-y-6">
          <Window title="GET_COACHED.EXE" tour="coach">
            <div className="space-y-4">
              {!canTakePart(me) ? (
                <p className="font-term text-xl text-ink/70">&gt; show your profile (and keep your handle linked) to get a coach.</p>
              ) : coach ? (
                <>
                  <p className="font-term text-xl">
                    &gt; your coach: {coach.handle ? <Handle handle={coach.handle} rating={coach.rating} /> : "deleted member"}
                  </p>
                  <Link href={`/coach/${encodeURIComponent(me.cfHandle!)}`} className="btn">MY PLAN ▶</Link>
                  <form action={endPairAction}>
                    <input type="hidden" name="pair" value={coach.id} />
                    <ConfirmSubmit message="Stop being coached? You go back to the pool.">END COACHING</ConfirmSubmit>
                  </form>
                </>
              ) : (
                <>
                  <p className="text-sm">
                    {pool
                      ? "You're in the pool. Star the coaches you'd like: they see you first, and you accept the offer you want."
                      : "Join the pool and a coach can pick you: they choose problems for you, set goals and follow your progress."}
                  </p>
                  <PoolForm note={pool?.note ?? ""} saved={Boolean(pool)} />
                  {pool && (
                    <form action={leavePoolAction}>
                      <ConfirmSubmit message="Leave the pool? Your stars and offers go too.">LEAVE THE POOL</ConfirmSubmit>
                    </form>
                  )}
                </>
              )}
            </div>
          </Window>

          {offers.length > 0 && (
            <Window title={`OFFERS (${offers.length})`}>
              <ul className="divide-y-2 divide-ink/10">
                {offers.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-start gap-3 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p>
                        {o.handle && <Handle handle={o.handle} rating={o.rating} />} <span className="text-ink/70">{o.rating ?? "unrated"} wants to coach you</span>
                      </p>
                      {o.message && <UserText className="text-ink/80" text={`“${o.message}”`} />}
                      {o.bio && <UserText className="text-ink/70" text={o.bio} />}
                    </div>
                    <AcceptOffer offer={o.id} />
                    <form action={declineOfferAction}>
                      <input type="hidden" name="offer" value={o.id} />
                      <button className="chip">DECLINE</button>
                    </form>
                  </li>
                ))}
              </ul>
            </Window>
          )}

          {pool && !coach && (
            <Window title={`COACHES (${coachesOpen.length})`}>
              {coachesOpen.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; no coach has a free slot right now. stay in the pool: they&apos;ll see you.</p>
              ) : (
                <ul className="divide-y-2 divide-ink/10">
                  {coachesOpen.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-start gap-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p>
                          <Handle handle={c.handle} rating={c.rating} />{" "}
                          <span className="text-ink/70">
                            {c.rating ?? "unrated"} · {c.capacity - c.trainees} free slot{c.capacity - c.trainees === 1 ? "" : "s"}
                          </span>
                        </p>
                        {c.bio && <UserText className="text-ink/80" text={c.bio} />}
                      </div>
                      <form action={starAction}>
                        <input type="hidden" name="coach" value={c.id} />
                        <input type="hidden" name="on" value={c.starred ? "0" : "1"} />
                        <button className="chip" aria-pressed={c.starred}>{c.starred ? "★ STARRED" : "☆ STAR"}</button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </Window>
          )}
        </div>
      )}

      {tab === "coach" && (
        <Window title={volunteered ? "COACH_SETTINGS.EXE" : "VOLUNTEER.EXE"} tour="coach">
          <div className="space-y-4">
            {!volunteered && (
              <p className="text-sm">
                Coach someone: pick problems for them, follow their progress and help them past where they&apos;re stuck. You can coach and have a coach at the same time. The head of training approves new coaches.
              </p>
            )}
            {volunteered && !isActiveCoach(row) && <p className="font-term text-xl">&gt; thanks for volunteering! the head of training will approve you soon.</p>}
            {isActiveCoach(row) && <p className="font-term text-xl">&gt; you&apos;re an approved coach. pick trainees from the pool below.</p>}
            <VolunteerForm capacity={row?.capacity ?? 2} bio={row?.bio ?? ""} max={Math.max(MAX_CAPACITY, volunteered ? row!.capacity : 0)} saved={volunteered} />
            {volunteered && (
              <form action={stopCoachingAction}>
                <ConfirmSubmit message="Stop coaching? Coming back later needs approving again.">STOP COACHING</ConfirmSubmit>
              </form>
            )}
          </div>
        </Window>
      )}

      {coaching && (
        <Window title={`YOUR_TRAINEES (${trainees.length}/${row!.capacity})`}>
          {trainees.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; no trainees yet. send an offer to someone in the pool.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {trainees.map((t) => {
                const pulse = t.traineeId ? pulses.get(t.traineeId) : undefined;
                const maxWk = pulse ? Math.max(1, ...pulse.weeks) : 1;
                const inactive = pulse ? pulse.daysSinceLast === null || pulse.daysSinceLast >= 7 : false;
                const lowSolo = pulse?.soloShare != null && pulse.soloShare < 0.5;
                return (
                  <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {t.handle ? <Handle handle={t.handle} rating={t.rating} /> : "deleted member"}
                        <span className="text-ink/70">{t.rating ?? "unrated"}</span>
                        {inactive && (
                          <span className="border border-signal/60 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] text-signal">
                            {pulse?.daysSinceLast == null ? "NO SOLVES 6W" : `INACTIVE ${pulse.daysSinceLast}D`}
                          </span>
                        )}
                        {pulse?.threeDrops && (
                          <span className="border border-signal/60 bg-signal/15 px-1.5 py-0.5 font-pixel text-[8px] text-signal">3× DROP</span>
                        )}
                        {lowSolo && (
                          <span className="border border-amber/80 bg-amber/20 px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                            SOLO {Math.round(pulse!.soloShare! * 100)}%
                          </span>
                        )}
                        {pulse && !inactive && !pulse.threeDrops && !lowSolo && (
                          <span className="border border-phosphor/70 bg-phosphor/15 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">ON TRACK</span>
                        )}
                      </div>
                      {pulse && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-term text-base text-ink/75">
                          <span>{pulse.solves30d} solves (30d)</span>
                          {pulse.soloShare != null && <span>{Math.round(pulse.soloShare * 100)}% solo</span>}
                          {pulse.recentDelta != null && (
                            <span className={pulse.recentDelta >= 0 ? "text-acm-dark" : "text-signal"}>
                              last 3 rounds: {signed(pulse.recentDelta)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {pulse && (
                      <div className="flex h-7 items-end gap-0.5" title={`Solves per week (last 6 weeks): ${pulse.weeks.join(", ")}`} aria-label="Last 6 weeks activity">
                        {pulse.weeks.map((n, idx) => (
                          <span
                            key={idx}
                            className="block w-2 rounded-t-[2px] border border-line/40 bg-acm"
                            style={{ height: `${n ? Math.max(18, Math.round((n / maxWk) * 100)) : 10}%`, opacity: n ? 1 : 0.2 }}
                          />
                        ))}
                      </div>
                    )}

                    {t.handle && <Link href={`/coach/${encodeURIComponent(t.handle)}`} className="chip">MANAGE ▶</Link>}
                    <form action={endPairAction}>
                      <input type="hidden" name="pair" value={t.id} />
                      <ConfirmSubmit message={`Stop coaching ${t.handle ?? "them"}? They go back to the pool.`}>END</ConfirmSubmit>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
        </Window>
      )}

      {coaching && (
        <Window title={`THE_POOL (${poolSeen.length})`}>
          {poolSeen.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nobody is looking for a coach right now.</p>
          ) : (
            <ul className="divide-y-2 divide-ink/10">
              {poolSeen.map((m) => (
                <li key={m.id} className="space-y-1 py-2 text-sm">
                  <p>
                    {m.starredMe && <span title="starred you">★ </span>}
                    <Handle handle={m.handle} rating={m.rating} />{" "}
                    <span className="text-ink/70">
                      {m.rating ?? "unrated"} · {m.recent} solve{m.recent === 1 ? "" : "s"} in 30 days
                      {m.weak.length > 0 && ` · weak: ${m.weak.join(", ")}`}
                    </span>
                  </p>
                  {m.note && <UserText className="text-ink/80" text={m.note} />}
                  {sent.has(m.id) ? (
                    <form action={withdrawOfferAction} className="flex items-center gap-2">
                      <input type="hidden" name="offer" value={sent.get(m.id)} />
                      <span className="text-ink/70">offer sent</span>
                      <button className="chip">WITHDRAW</button>
                    </form>
                  ) : (
                    freeSlots > 0 && <OfferForm trainee={m.id} handle={m.handle} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </Window>
      )}
    </div>
  );
}
