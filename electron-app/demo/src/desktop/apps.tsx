/** The made-up apps on the demo desktop. Their content is decoration; what Tempo sees is the app name and window title. */
import { BROWSER_TABS } from '../world/activities'

export function BrowserContent({ tab, onTab }: { tab: number; onTab: (index: number) => void }) {
  const active = BROWSER_TABS[tab]
  return (
    <div className="browser">
      <div className="browser-tabs" role="tablist">
        {BROWSER_TABS.map((entry, index) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={index === tab}
            className={index === tab ? 'browser-tab active' : 'browser-tab'}
            onClick={() => onTab(index)}
            title={entry.title}
          >
            <span className={'tab-favicon ' + entry.id} />
            <span className="tab-title">{entry.title}</span>
          </button>
        ))}
      </div>
      <div className="browser-address"><span>{active.url}</span></div>
      <div className="browser-page">{PAGES[active.id]}</div>
    </div>
  )
}

const PAGES: Record<string, JSX.Element> = {
  paper: (
    <div className="page-pdf">
      <article>
        <h2>Why is it so hard to do my work? Attention residue when switching between tasks</h2>
        <p className="muted">Journal article · 2024 · page 3 of 21</p>
        <p>When people move from one task to another, part of their attention stays with the previous task. Residue is higher when the first task was left unfinished, and it lowers performance on the task that follows.</p>
        <p>In two experiments, participants who wrote a short plan for the interrupted task before switching showed less residue and performed better on the next task.</p>
        <h3>2. Method</h3>
        <p>Participants (N = 112) completed a word puzzle and were interrupted after five minutes or allowed to finish before starting a lexical decision task.</p>
      </article>
    </div>
  ),
  plots: (
    <div className="page-docs">
      <nav><strong>Plotting guide</strong><span>Line charts</span><span className="current">Bar charts</span><span>Scatter plots</span><span>Labels and legends</span></nav>
      <article>
        <h2>Bar charts with error bars</h2>
        <p>Pass the standard errors as <code>yerr</code>. Keep axis labels short and put units in brackets.</p>
        <pre>{`ax.bar(groups, means, yerr=errors, capsize=4)
ax.set_ylabel("Response time [ms]")
ax.set_xlabel("Condition")`}</pre>
        <div className="mini-chart" aria-hidden="true"><span style={{ height: '62%' }} /><span style={{ height: '84%' }} /><span style={{ height: '48%' }} /></div>
      </article>
    </div>
  ),
  french: (
    <div className="page-french">
      <h2>Unité 14 : Au marché</h2>
      <div className="audio"><span className="play" /> <span className="bar"><span /></span> <span>2:14 / 6:40</span></div>
      <ol>
        <li>Qu’est-ce que la cliente achète ? <span className="muted">(What does the customer buy?)</span></li>
        <li>Combien coûtent les pommes ?</li>
        <li>Pourquoi le marchand donne-t-il une réduction ?</li>
      </ol>
    </div>
  ),
  video: (
    <div className="page-video">
      <div className="player"><span className="big-play" /></div>
      <h2>Top 10 overtakes of the season</h2>
      <p className="muted">2.1M views · Up next: Best onboard laps, ranked</p>
      <div className="up-next">
        <div><span className="thumb" />Every pit stop under two seconds</div>
        <div><span className="thumb" />Rookies who surprised everyone</div>
      </div>
    </div>
  ),
  forum: (
    <div className="page-forum">
      {[
        ['Movies · 4h', 'What film can you watch again and again?', '1.4k comments'],
        ['Cooking · 6h', 'I tried every way to cook rice. Here is what worked', '812 comments'],
        ['Travel · 9h', 'Underrated cities for a weekend trip?', '2.3k comments'],
        ['Gaming · 11h', 'The hardest level you ever finished', '3.1k comments']
      ].map(([meta, title, comments]) => (
        <div className="post" key={title}><span className="muted">{meta}</span><strong>{title}</strong><span className="muted">{comments}</span></div>
      ))}
    </div>
  )
}

export function WriterContent() {
  return (
    <div className="writer">
      <div className="writer-toolbar"><span>Body</span><span>B</span><span>I</span><span>U</span><span className="muted">Saved</span></div>
      <div className="writer-page" contentEditable suppressContentEditableWarning spellCheck={false}>
        <h2>4.2 Results</h2>
        <p>Participants who switched tasks before finishing showed slower responses on the next task. The effect was largest in the first two minutes after the switch and faded by minute five.</p>
        <p>Table 4.3 lists the mean response times per condition. Writing a short plan before the switch reduced the cost by about a third (Figure 3).</p>
        <p>Next, describe the follow-up sessions…</p>
      </div>
    </div>
  )
}

export function CodeContent() {
  return (
    <div className="code">
      <div className="code-sidebar"><span className="muted">ANALYSIS</span><span className="current">results_4_2.py</span><span>figures.py</span><span>sessions.csv</span></div>
      <pre className="code-editor">{`import pandas as pd
from figures import bar_with_errors

df = pd.read_csv("sessions.csv")
switch = df[df.condition == "switch"]
stay = df[df.condition == "stay"]

# Cost in the first two minutes after a switch
cost = switch.rt.mean() - stay.rt.mean()
print(f"switch cost: {cost:.0f} ms")

bar_with_errors(df, "condition", "rt",
                ylabel="Response time [ms]")`}</pre>
    </div>
  )
}

export function ChatContent() {
  return (
    <div className="chat">
      <div className="bubble">Who is in for hiking on Saturday?</div>
      <div className="bubble">I found a route with a lake at the top</div>
      <div className="bubble mine">Count me in!</div>
      <div className="bubble">Great, leaving at 8 then</div>
      <div className="chat-input">Message</div>
    </div>
  )
}
