import { useEffect, useRef, useState } from "react";
import { soundEngine as sound } from "../audio/soundEngine";
import { HoleCardPair } from "./HoleCardPair";
import "./practice.css";

function Tower({ count }: { count: number }) {
  return (
    <div className="tower" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} style={{ bottom: i * 6 }}>
          ♠
        </i>
      ))}
    </div>
  );
}

function Tape({ step, long }: { step: number; long: boolean }) {
  const recovered = step >= 6;
  const direction = long ? 1 : -1;
  const y = (n: number) => 100 - n * direction;
  const line =
    `M 8 100 L 82 ${y(15)} 140 ${y(8)} 200 ${y(40)}` +
    (step >= 4 ? ` L 245 ${y(25)} 315 ${y(-80)}` : "") +
    (recovered ? ` L 370 ${y(-40)} 414 ${y(10)} 464 ${y(60)}` : "");
  const x = recovered ? 464 : step >= 4 ? 315 : 200;
  const end = y(recovered ? 60 : step >= 4 ? -80 : 40);
  return (
    <div className="tape">
      <div>
        SOL PRICE <b>${(100 + direction * (recovered ? 0.09 : step >= 4 ? -0.12 : 0.06)).toFixed(2)}</b>
      </div>
      <svg aria-hidden="true" viewBox="0 0 480 200">
        <path d="M0 100H480" stroke="#948e77" strokeDasharray="5 5" />
        <path d={`M0 ${y(-63.33)}H480`} stroke="var(--red)" strokeDasharray="4 4" />
        <text x="6" y={y(-63.33) - 7} fill="#ff8479">
          LIQUIDATION ${long ? "99.905" : "100.095"}
        </text>
        <text x="6" y="121" fill="var(--paper)">
          START $100
        </text>
        <path
          key={step}
          className="inkLine"
          d={line}
          pathLength="1"
          fill="none"
          stroke={step === 4 ? "var(--red)" : "var(--acid)"}
          strokeWidth="5"
          strokeLinejoin="round"
        />
        <circle cx={x} cy={end} r="7" fill="var(--paper)" />
      </svg>
    </div>
  );
}

export function Practice({ exit, guided }: { exit: () => void; guided: () => void }) {
  const [step, setStep] = useState(0);
  const [long, setLong] = useState(true);
  const [peek, setPeek] = useState(false);
  const [power, setPower] = useState(50);
  const heading = useRef<HTMLHeadingElement>(null);
  const extra = step >= 9,
    victory = step === 8 || step === 13;
  const ghost = step >= 4 && !extra;
  const side = long ? "LONG" : "SHORT";
  const copy = peek
    ? [
        "Caught at zero.",
        "At showdown both scores are revealed. VEX-09 is still in play and beats your −100%. You lose the 10 you put in. Rewind and try a bluff.",
        "Rewind to the rebound",
      ]
    : [
        [
          "The pot is the prize.",
          "Your stack is 100 chips. Both players put 10 in the pot. Win it with a higher score or make VEX-09 fold (give up).",
          "Put in 10 chips",
        ],
        [
          "Pick a side.",
          "The chart tracks SOL, a digital coin. LONG scores when its price rises. SHORT scores when it falls. Which move do you want?",
          "",
        ],
        [
          "Turn up the risk.",
          `Leverage multiplies gains and losses. A 0.06% price move your way at ${power}× scores +${power * 0.06}%. ${power === 50 ? "Try 1000×." : "Seal both cards. Only you can see them."}`,
          "Seal my hand",
        ],
        [
          "Up 60%.",
          `SOL moved ${long ? "up" : "down"} 0.06%. Your ${side} scores +60%. That’s your position score (PnL). Your stack still holds 90 chips.`,
          "Move the price against me",
        ],
        [
          "Liquidated.",
          "The price crossed your red line. Your position is stuck at −100%, even if SOL bounces back. What did VEX-09 see?",
          "Look through their eyes",
        ],
        [
          "You’re a Ghost.",
          "VEX-09 sees the chart and your bets. Your cards and liquidation are hidden. You can still win.",
          "Watch SOL reverse",
        ],
        [
          "Bluff the comeback.",
          "SOL recovered. Your score didn’t. Raise to look strong and make VEX-09 fold. In a timed hand, raise before the last 5 seconds.",
          "Bluff · Raise 40 chips",
        ],
        [
          "VEX-09 folds.",
          "You put in 40 more chips. VEX-09 could match your raise (call) or give up (fold). They gave up. Your 50 remaining chips are safe.",
          "Collect the 60-chip pot",
        ],
        [
          "Ghost Pot!",
          "50 left + 60 from the pot = 110 chips. You started with 100. In competitive hands, your rival can call your bluff.",
          "Choose Guided Ghost",
        ],
        [
          "Buy a clue.",
          "New hand. Both put in 10. You’re LONG at 50×. Pay 5 into the pot to peek at one of VEX-09’s cards.",
          "Scan · Pay 5 chips",
        ],
        [
          "SHORT. For now.",
          "You learned their direction at the instant you scanned. Their leverage and liquidation are still private. A flip can change that direction.",
          "Let VEX-09 scan me",
        ],
        [
          "They saw LONG.",
          "VEX-09 paid 5 and saw your direction. Flip once to reverse it. You get 3 seconds to Counter-Flip in a timed game. Practice is paused.",
          "Counter-Flip to SHORT",
        ],
        [
          "Their read is stale.",
          "You’re SHORT. Their scan still says LONG. At zero, if nobody owes a call, both hands show. The higher position score wins.",
          "Drop SOL 0.1% · Showdown",
        ],
        [
          "Showdown.",
          "Both went SHORT. Your 50× scored +5%. Their 250× scored +25%. VEX-09 takes 30. You keep 85. A tied score splits the pot.",
          "Choose Guided Ghost",
        ],
      ][step];
  const total = extra ? 5 : 9,
    index = extra ? step - 8 : step + 1;
  const pot = step === 0 ? 0 : step === 7 || step === 8 ? 60 : step >= 11 ? 30 : step === 10 ? 25 : 20;
  const mine = step === 0 ? 100 : step === 7 ? 50 : step === 8 ? 110 : step >= 10 ? 85 : 90;
  const rival = step === 0 ? 100 : step === 13 ? 115 : step >= 11 ? 85 : 90;
  function go(n: number) {
    setPeek(false);
    if (n === 0) {
      setPower(50);
      setLong(true);
    }
    if (n === 1 || n === 7) sound.chipSlam();
    else if (n === 4) sound.silentLiquidationCrack();
    else if (n === 8) sound.potVictory();
    else if (n === 10) sound.scanLaser();
    else if (n === 11) sound.counterScanHeartbeat();
    else if (n === 12) sound.flipRelay(false);
    else sound.cardSnap();
    setStep(n);
  }
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step, peek]);
  const score = ghost ? "−100%" : step === 3 ? "+60%" : step === 13 ? "+5%" : "0%";
  return (
    <main className="lesson" data-step={step} aria-label="Learn to play">
      <nav aria-label="Lesson controls">
        <button onClick={() => (peek ? go(6) : step ? go(step - 1) : exit())} data-testid="lesson-back">
          ← {step ? "Back" : "Exit"}
        </button>
        <div>
          <b>
            {extra ? "BONUS · SCAN" : "GHOST HAND"}　{index} / {total}
          </b>
          <progress value={index} max={total} aria-label="Lesson progress" />
        </div>
        <button onClick={exit} data-testid="lesson-exit">
          Skip to lobby
        </button>
      </nav>
      <div className="lessonSpread">
        <section className="lab" aria-label="Practice table">
          <header>
            <img src="/vex.webp" alt="" />
            <div>
              VEX-09
              <small>
                {step === 7 || step === 8
                  ? "FOLDED"
                  : step === 11 || step === 12
                    ? "READ · LONG"
                    : step === 13
                      ? "SHORT · 250× · +25%"
                      : "RIVAL"}
              </small>
            </div>
            <div>
              {" "}
              {peek ? 110 : rival}
              <small>RIVAL STACK</small>
            </div>
          </header>
          <div className="scene">
            {peek ? (
              <div className="payoff">
                <img src="/vex.webp" alt="" />
                <b>−10 CHIPS</b>
              </div>
            ) : step < 2 ? (
              <div key={step} className="pool">
                <div>
                  <Tower count={step ? 5 : 1} />
                  <Tower count={step ? 5 : 1} />
                </div>
                <b>{pot} CHIPS</b>
                <small>{step ? "10 FROM EACH PLAYER" : "IN THE POT"}</small>
              </div>
            ) : step === 2 ? (
              <div className="multiplier" aria-live="polite">
                <small>0.06% × {power}</small>
                <b key={power}>+{power * 0.06}%</b>
                <small>POSITION SCORE</small>
              </div>
            ) : step === 5 ? (
              <div className="peek">
                <small>VEX-09’S VIEW OF YOU</small>
                <HoleCardPair practice variant="opponent" sealed side={0} leverage={0} />
                <b>STATUS UNKNOWN</b>
              </div>
            ) : step === 7 || victory ? (
              <div className="payoff">
                <img src={step === 8 ? "/crown.webp" : "/vex.webp"} alt="" />
                <b>{step === 7 ? "FOLDED" : step === 8 ? "+10 CHIPS" : "−15 CHIPS"}</b>
              </div>
            ) : extra ? (
              <div className="peek">
                <small>{step === 13 ? "VEX-09 · REVEALED" : "YOUR READ ON VEX-09"}</small>
                <HoleCardPair
                  practice
                  variant={step === 13 ? "player" : "opponent"}
                  sealed
                  side={-1}
                  leverage={step === 13 ? 250 : 0}
                  scannedSide={step > 9 ? -1 : null}
                />
                <b>{step === 13 ? "+25%" : step === 9 ? "SEALED" : "SHORT · LEVERAGE HIDDEN"}</b>
              </div>
            ) : (
              <>
                <Tape step={step} long={long} />
                {ghost && <img className="apparition" src="/ghost.webp" alt="" />}
              </>
            )}
          </div>
          <footer>
            {step >= 2 && step !== 5 ? (
              <HoleCardPair
                practice
                variant="player"
                sealed
                side={extra ? (step >= 12 ? -1 : 1) : long ? 1 : -1}
                leverage={extra ? 50 : power}
                liquidated={ghost}
              />
            ) : (
              <div className="playerTag">{step === 5 ? "YOU" : "YOU"}</div>
            )}
            {step >= 2 && step !== 5 && (
              <div>
                <small>{ghost ? "GHOST" : "YOUR PNL"}</small>
                <b className={ghost ? "dead" : ""}>{score}</b>
              </div>
            )}
            <div>
              <small>YOUR STACK</small>
              <b>{mine}</b>
            </div>
            {step > 1 && (
              <div>
                <small>{victory || peek ? "PAID" : "POT"}</small>
                <b>{pot}</b>
              </div>
            )}
          </footer>
        </section>
        <section className="coach">
          <div className="kicker">
            <i />
            LOCAL PRACTICE　/　NO CLOCK
          </div>
          <h1 ref={heading} tabIndex={-1} aria-describedby="lesson-copy">
            {copy[0]}
          </h1>
          <p id="lesson-copy">{copy[1]}</p>
          {step === 1 ? (
            <div className="options">
              {[true, false].map((up) => (
                <button
                  key={String(up)}
                  onClick={() => {
                    setLong(up);
                    go(2);
                  }}
                >
                  {up ? "▲ LONG · UP" : "▼ SHORT · DOWN"}
                </button>
              ))}
            </div>
          ) : (
            <>
              {step === 2 && (
                <div className="options">
                  {[50, 1000].map((n) => (
                    <button
                      key={n}
                      aria-pressed={power === n}
                      onClick={() => {
                        sound.cardSnap();
                        setPower(n);
                      }}
                    >
                      {n}×
                    </button>
                  ))}
                </div>
              )}
              {victory && <small>Next · Timed Devnet demo with scripted prices</small>}
              <button
                className="deal"
                data-testid="lesson-next"
                disabled={step === 2 && power !== 1000}
                onClick={() => (peek ? go(6) : victory ? guided() : go(step + 1))}
              >
                {copy[2]} <span>→</span>
              </button>
              {step === 6 && !peek && (
                <button
                  className="whatIf"
                  onClick={() => {
                    setPeek(true);
                    sound.cardSnap();
                  }}
                >
                  What if I wait for showdown?
                </button>
              )}
              {victory && (
                <div className="options bonus">
                  <button onClick={() => go(0)}>Replay lesson</button>
                  <button onClick={() => go(9)}>{extra ? "Replay bonus" : "Learn Scan + Flip"}</button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
