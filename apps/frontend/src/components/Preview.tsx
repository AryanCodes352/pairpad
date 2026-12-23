import { UsersRound } from 'lucide-react'

function Trails() {
  return (
    <svg className="trails" viewBox="0 0 900 640" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="orbit" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#ff996d" stopOpacity="0" />
          <stop offset=".17" stopColor="#ff799e" />
          <stop offset=".55" stopColor="#fc74cd" stopOpacity=".2" />
          <stop offset=".85" stopColor="#bc92ff" />
          <stop offset="1" stopColor="#987aff" stopOpacity="0" />
        </linearGradient>
        <path id="star" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10" />
      </defs>
      <g stroke="url(#orbit)">
        <ellipse cx="460" cy="322" rx="438" ry="142" transform="rotate(-27 460 322)" opacity=".6" />
        <ellipse
          cx="460"
          cy="322"
          rx="420"
          ry="159"
          transform="rotate(-34 460 322)"
          opacity=".35"
        />
      </g>
      <g fill="#ffa3c7">
        <use href="#star" x="110" y="384" />
        <use href="#star" x="297" y="551" />
        <circle cx="225" cy="81" r="2.5" />
      </g>
      <g fill="#c7abff">
        <use href="#star" x="675" y="64" />
        <use href="#star" x="786" y="259" />
        <circle cx="591" cy="570" r="2.7" />
      </g>
    </svg>
  )
}

export function Preview() {
  return (
    <div
      className="illustration"
      role="img"
      aria-label="Example of Maya and Alex editing TypeScript together"
    >
      <Trails />
      <div className="sample" aria-hidden="true">
        <div className="sample-bar">
          <div className="dots">
            <i />
            <i />
            <i />
          </div>
          <span className="flex items-center gap-2">
            <b className="ts-icon">TS</b>index.ts
          </span>
        </div>
        <div className="source">
          <div>
            <em>const</em> <b>team</b> = [<s>"Maya"</s>, <s>"Alex"</s>]
          </div>
          <div />
          <div>
            <em>function</em> <strong>greet</strong>(
            <span className="selection maya">
              name<i>Maya</i>
            </span>
            : <u>string</u>) {'{'}
          </div>
          <div>
            {'  '}
            <em>return</em> <s>{'`Hello, '}</s>
            <em>{'${'}</em>name<em>{'}'}</em>
            <s>{'!`'}</s>
          </div>
          <div>{'}'}</div>
          <div />
          <div>
            <b>team</b>.<strong>forEach</strong>(name <em>=&gt;</em> {'{'}
          </div>
          <div>
            {'  '}
            <b>console</b>.<strong>log</strong>(
            <span className="selection alex">
              <strong>greet</strong>(name)<i>Alex</i>
            </span>
            )
          </div>
          <div>{'})'}</div>
        </div>
        <div className="sample-footer">
          <span className="flex items-center gap-2">
            <UsersRound size={15} />2 connected
          </span>
          <span>TypeScript</span>
        </div>
      </div>
    </div>
  )
}
