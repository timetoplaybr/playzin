import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { EventBus } from './game/EventBus';
import { type IRefPhaserGame, PhaserGame } from './PhaserGame';
import { GAME_FOOTER, helpFor } from './game/help';
import { PLAYERS, css } from './game/constants';

/**
 * Shell React: o canvas do Phaser + o que é melhor em HTML do que em pixel art (hoje, a janela de controles).
 * O Phaser fala com o React pelo EventBus ('current-scene-ready', 'help', 'open-help').
 * Lembre: o que é HTML não aparece nas capturas de tela do console (só o canvas).
 */

/** Botões do controle (padrão Xbox) que abrem/fecham a ajuda. */
const PAD_HELP = 4; // LB
const PAD_CLOSE = 1; // B (só fecha)

/** Quem joga no teclado tem uma coluna (jogando sozinho, uma coluna "TECLADO"). */
const KEYBOARD_COLUMNS = PLAYERS.length === 1 ? [{ ...PLAYERS[0], name: 'TECLADO' }] : PLAYERS.slice(0, 2);

/** Seta em pixel art (7×7, apontando para cima; as outras giram). */
function Arrow({ deg }: { deg: number }) {
  return (
    <svg className="px-ico" viewBox="0 0 7 7" style={{ transform: `rotate(${deg}deg)` }} aria-hidden>
      <path d="M3 0h1v1h1v1h1v1h1v1h-2v3h-3v-3h-2v-1h1v-1h1v-1h1z" />
    </svg>
  );
}

/** Direcional do controle (uma cruz em pixel art). */
function DPad() {
  return (
    <svg className="px-ico" viewBox="0 0 7 7" aria-hidden>
      <path d="M2 0h3v2h2v3h-2v2h-3v-2h-2v-3h2z" />
      <path className="hole" d="M3 3h1v1h-1z" />
    </svg>
  );
}

const ARROWS: Record<string, { deg: number; name: string }> = {
  '↑': { deg: 0, name: 'seta para cima' },
  '→': { deg: 90, name: 'seta para a direita' },
  '↓': { deg: 180, name: 'seta para baixo' },
  '←': { deg: 270, name: 'seta para a esquerda' },
};
/** botões redondos do controle (cores do padrão Xbox) */
const PAD_ROUND = new Set(['A', 'B', 'X', 'Y', 'L', 'R']);
/** botões compridos do controle */
const PAD_PILL = new Set(['LB', 'RB', 'LT', 'RT', 'START', 'BACK', 'R3']);

/** Uma tecla/botão. `pad`: estamos falando do controle (A/B/X/Y viram os botões coloridos). */
function Key({ k, pad = false }: { k: string; pad?: boolean }) {
  const arrow = ARROWS[k];
  if (arrow)
    return (
      <kbd className="key key-ico" aria-label={arrow.name}>
        <Arrow deg={arrow.deg} />
      </kbd>
    );
  if (k === 'setas')
    return (
      <span className="key-group" aria-label="setas">
        {['↑', '←', '↓', '→'].map((a) => (
          <Key key={a} k={a} />
        ))}
      </span>
    );
  if (k === '+')
    return (
      <span className="pbtn pbtn-dpad" aria-label="direcional">
        <i>
          <DPad />
        </i>
      </span>
    );
  if (pad && PAD_ROUND.has(k))
    return (
      <span className={`pbtn pbtn-${k.toLowerCase()}`}>
        <i>{k}</i>
      </span>
    );
  if (PAD_PILL.has(k)) return <kbd className="key key-pill">{k}</kbd>;
  return <kbd className="key">{k}</kbd>;
}

/** Texto com teclas entre colchetes: '[W] [A] mover' → botõezinhos em pixel art. */
function Keys({ text, pad = false }: { text: string; pad?: boolean }) {
  const parts = text.split(/(\[[^\]]+\])/g).filter(Boolean);
  const isKey = (p: string) => p.startsWith('[') && p.endsWith(']');
  const out: ReactNode[] = [];
  let group: ReactNode[] = [];
  const flush = () => {
    if (group.length) out.push(<span className="key-run" key={`g${out.length}`}>{group}</span>);
    group = [];
  };
  parts.forEach((p, i) => {
    if (isKey(p)) group.push(<Key key={i} k={p.slice(1, -1)} pad={pad} />);
    else if (!p.trim() && group.length && isKey(parts[i + 1] ?? '')) group.push(' ');
    else {
      flush();
      out.push(<span key={i}>{p}</span>);
    }
  });
  flush();
  return <>{out}</>;
}

function App() {
  const phaserRef = useRef<IRefPhaserGame | null>(null);
  const [scene, setScene] = useState('');
  const [help, setHelp] = useState(false);
  const helpRef = useRef(false);

  const page = helpFor(scene);

  const setHelpOpen = useCallback((open: boolean) => {
    if (helpRef.current === open) return;
    helpRef.current = open;
    setHelp(open);
    EventBus.emit('help', open); // a partida pausa enquanto a ajuda está aberta
  }, []);

  // teclado: H (ou ?, F1) abre/fecha; Esc fecha. Capturamos antes do jogo para o Esc não pausar/despausar junto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const toggle = e.code === 'KeyH' || e.key === '?' || e.code === 'F1';
      const close = helpRef.current && e.code === 'Escape';
      // com a ajuda aberta o jogo não recebe teclas (mas soltar uma tecla sempre passa, para nada ficar "preso")
      if (!toggle && !close && (!helpRef.current || e.type === 'keyup')) return;
      e.stopImmediatePropagation();
      if (toggle || close) e.preventDefault();
      if (e.type !== 'keydown' || e.repeat) return;
      if (toggle) setHelpOpen(!helpRef.current);
      else if (close) setHelpOpen(false);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    window.addEventListener('keyup', onKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      window.removeEventListener('keyup', onKey, { capture: true });
    };
  }, [setHelpOpen]);

  // o jogo pode abrir a janela sozinho (ex.: no começo de uma fase com mecânica nova)
  useEffect(() => {
    const open = () => setHelpOpen(true);
    EventBus.on('open-help', open);
    return () => {
      EventBus.removeListener('open-help', open);
    };
  }, [setHelpOpen]);

  // controle: LB abre/fecha; B fecha
  useEffect(() => {
    const prev: Record<string, boolean> = {};
    let raf = 0;
    const poll = () => {
      for (const pad of navigator.getGamepads?.() ?? []) {
        if (!pad) continue;
        for (const b of [PAD_HELP, PAD_CLOSE]) {
          const k = `${pad.index}:${b}`;
          const down = !!pad.buttons[b]?.pressed;
          if (down && !prev[k]) {
            if (b === PAD_HELP) setHelpOpen(!helpRef.current);
            else if (helpRef.current) setHelpOpen(false);
          }
          prev[k] = down;
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [setHelpOpen]);

  const footer = page.footer ?? (page.inGame ? GAME_FOOTER : '');

  return (
    <div id="app">
      <PhaserGame ref={phaserRef} onSceneChange={setScene} />
      <button className="help-hint" onClick={() => setHelpOpen(true)}>
        <Key k="H" /> ou <Key k="LB" /> controles
      </button>

      {help && (
        <div className="modal-backdrop" onClick={() => setHelpOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Controles" onClick={(e) => e.stopPropagation()}>
            <header className="sheet-head">
              <h1>CONTROLES</h1>
              <p className="where">{page.title}</p>
            </header>

            <table className="help-table">
              <thead>
                <tr>
                  <th />
                  {KEYBOARD_COLUMNS.map((p) => (
                    <th key={p.id}>
                      <span className="tag" style={{ ['--c' as string]: css(p.color) }}>
                        {p.name}
                      </span>
                    </th>
                  ))}
                  <th>
                    <span className="tag pad">CONTROLE</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {page.rows.map((r) => (
                  <tr key={r.label}>
                    <td className="label">{r.label}</td>
                    {KEYBOARD_COLUMNS.map((p) => (
                      <td key={p.id}>
                        <Keys text={r.keys[p.id] ?? ''} />
                      </td>
                    ))}
                    <td>
                      <Keys text={r.pad} pad />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {page.tips && (
              <section className="tips">
                <h2>DICAS</h2>
                <ul>
                  {page.tips.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </section>
            )}

            {footer && (
              <div className="chips">
                {footer.split('·').map((part) => (
                  <span className="chip" key={part}>
                    <Keys text={part.trim()} />
                  </span>
                ))}
              </div>
            )}
            {import.meta.env.DEV && <p className="dev">(dev) cena: {scene}</p>}

            <p className="close">
              fechar <Key k="H" /> <Key k="Esc" /> <Key k="LB" /> <Key k="B" pad />
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
