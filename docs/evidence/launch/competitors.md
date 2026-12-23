<!-- 競合の調査の記録。2026-12-22 に、公開されているページを読んで作った。要点と使い方は docs/PRODUCT_PLAN.md。 -->

> **読み方**：voxigon の計画（[PRODUCT_PLAN.md](../../PRODUCT_PLAN.md)）の根拠にした調査の全文。印のない項目は 2026-12-22 にリンク先で確かめた。†は検索の抜粋だけで確かめた。料金と機能は変わるので、公に引用する前にもう一度確かめる。

# Five website/3D builders: verified facts, 22 December 2026

**Dora has closed, so there are four live rivals, not five.** Its sign-up page says it "will be shutting down on May 1, 2026" ([†](https://www.dora.run/signup/ai)). A tool directory lists it as discontinued from that date ([source](https://tooldirectory.ai/tools/dora-ai-text-to-website-technology)). In my view, Spline is now the closest 3D-first rival.

- **No mark:** read on the linked page on 22 December 2026.
- **†:** seen only as a search excerpt, not the full page.
- **Unverified:** not confirmed on an official page.

## 1. STUDIO

Priced per site, with separate [yen](https://studio.design/ja/pricing) and [dollar](https://studio.design/pricing) prices.

| Plan | Yearly billing, per month | Monthly billing | Pages | CMS items |
|---|---|---|---|---|
| Free | 0 | 0 | 50 | 100 |
| Mini | ¥590 / $5 | ¥1,290 / $10 | 2 | 100 |
| Personal | ¥1,190 / $10 | ¥1,720 / $12 | 150 | 1,000 |
| Business | ¥3,980 / $25 | ¥5,460 / $35 | 300 | 5,000 |
| Business Plus | ¥9,980 / $80 | ¥12,900 / $110 | 300 | 15,000 |

- **Free plan:** studio.site address, badge and unlimited invited members. No own domain, custom code, password or redirects ([source](https://studio.design/pricing)). Visitor caps ended on all plans in July 2026 ([source](https://studio.design/ja/whats-new/remove-visitor-limit)).
- **Upgrade triggers:** an own domain or hidden badge needs any paid plan, and a third page needs Personal. Redirects or 10 CMS models need Business; activity logs need Business Plus ([source](https://help.studio.design/en/articles/4066297-how-to-choose-the-right-project-plan)).
- **Extra charges (yearly rates):** team workspace ¥1,450 per member/month, minimum three. The AI site generator starts at ¥19,800/month ([source](https://studio.design/ja/assistant)).
- **Pricing page:** the Japanese page has business and personal tabs with three cards each. The English page has a monthly/annual toggle with five cards. Both have a comparison table and FAQ. No refunds, and no site-plan trial shown.
- **Editor:** left icon rail and panel (Add, Pages, Layers, Styles), canvas, right settings panel, bottom breakpoint toolbar ([source](https://help.studio.design/en/articles/12112783-design-editor)).
- **Layout:** sections are dragged from the Add panel ([†](https://help.studio.design/en/articles/7220109-sections)). Boxes use margin, padding and gap ([†](https://help.studio.design/en/articles/1892843-box-layout-margin-padding-and-gap-spacing)). Breakpoints default to 1280, 840 and 540 px, project-wide ([source](https://help.studio.design/en/articles/4954050-how-to-set-breakpoints)).
- **Review and publish:** comments ([†](https://help.studio.design/en/articles/9069568-comment-in-design-editor)), version history ([source](https://help.studio.design/en/articles/12889360-right-panel)) and a list of changes before each update ([source](https://studio.design/ja/whats-new/update-202607)).
- **AI:** image and text editing, auto-responsive, layer renaming, SEO text. Limits exist but aren't published ([source](https://help.studio.design/en/articles/12910840-studio-s-ai-features)).
- **3D:** I found no native 3D. Scroll effects cover move, rotate, scale, opacity and filter ([source](https://help.studio.design/en/articles/14494654-conditional-styles-setting-up-scroll-effects)).

## 2. Framer

Priced per site ([yearly prices](https://www.framer.com/compare/framer-vs-webflow), [limits](https://www.framer.com/pricing)).

| Plan | Yearly billing, per month | Monthly billing | Pages | CMS items | Bandwidth | AI credits/month |
|---|---|---|---|---|---|---|
| Free | $0 | $0 | 1,000 | not stated | 5 GB | 500 |
| Basic | $10 | $15 (unverified) | 30 | 1,000 | 50 GB | 1,000 |
| Pro | $30 | $45 (unverified) | 150 | 2,500 | 100 GB | 3,000 |

The monthly prices come from [a review site](https://allaboutcookies.org/framer-pricing).

- **Free plan:** Framer address, "Made in Framer" banner ([source](https://www.framer.com/help/articles/best-use-cases-for-each-framer-plan/)) and three editors. No own domain.
- **Upgrade triggers:** an own domain or no banner needs Basic. Staging, redirects, branching or a third CMS collection needs Pro.
- **Extra charges:** $20/month per extra editor and $20 per added language.
- **Refunds:** 7 days, or 14 in the EU and Turkey ([source](https://www.framer.com/help/articles/subscriptions-and-charges/)). Only Enterprise lists a trial.
- **Pricing page:** four cards, "Yearly billing" toggle, comparison table, 11 FAQs.
- **Editor:** top toolbar (insert, branch, preview, publish), left sidebar (Pages, Layers, Assets), free canvas, and a right panel that follows the selection ([source](https://www.framer.com/academy/lessons/framer-interface)). ⌘K opens quick actions ([†](https://www.framer.com/shortcuts)).
- **Layout:** Stacks for one direction, grids for rows and columns ([source](https://www.framer.com/academy/lessons/layout-sizing)). Desktop changes flow down to tablet and phone ([source](https://www.framer.com/academy/lessons/making-a-site-responsive-using-agents)).
- **Review:** press C to comment; branches are reviewed before merging ([source](https://www.framer.com/collaborate/)). Text can also be edited on the live site ([†](https://www.framer.com/help/articles/on-page-editing/)).
- **AI:** a chat agent takes selected layers as context and keeps results editable ([source](https://www.framer.com/agents/)). A landing page costs about 300 credits, a small edit about 50 ([source](https://www.framer.com/blog/ai-credits-simpler-plans-and-lower-prices/)).
- **3D:** frames can rotate with perspective and depth ([source](https://www.framer.com/blog/teaching-the-framer-agent-to-design-in-3d/)). Models need a Spline embed ([source](https://www.framer.com/blog/3d-objects/)) or a marketplace component ([†](https://www.framer.com/marketplace/components/scroll-3d-model/)).

## 3. Webflow

A site plan, plus a workspace plan and seats ([prices](https://webflow.com/pricing), [monthly billing](https://webflow.com/blog/simplified-plans-and-updated-pricing-2026)).

| Site plan | Yearly billing, per month | Monthly billing | Pages | CMS items | Bandwidth |
|---|---|---|---|---|---|
| Starter | $0 | $0 | 2 | 50 | 1 GB |
| Basic | $15 | $25 | 300 | none | 10 GB |
| Premium | $25 | $39 | not captured | 20,000 | 50 GB, up to 2.5 TB paid |
| Team | $2,500 | annual contract only | 500 | 20,000 | 30 TB/year |

- **Also billed (yearly rates):** workspace $16–49/month, full seat $39, limited seat $15. The language add-on starts at $9/month.
- **Free plan:** webflow.io address, badge, 50 form submissions, 200 AI credits/month.
- **Upgrade triggers:** an own domain needs Basic, a full CMS needs Premium, and code export needs a paid workspace.
- **Refunds:** 14 days on new plans, none on renewals ([†](https://help.webflow.com/hc/en-us/articles/40102090399635-Webflow-Refund-Policy)). No trial mentioned.
- **Pricing page:** separate groups for site, platform, shop and workspace plans, two or three columns each. It has a monthly/yearly toggle, expandable tables and 15 FAQs.
- **Editor:** left toolbar; top bar with pages, languages, breakpoints, comments, preview and publish; right style panel ([source](https://university.webflow.com/videos/welcome-to-the-webflow-ui)).
- **Layout:** press A for elements and prebuilt sections ([†](https://help.webflow.com/hc/en-us/articles/33961270096659-The-Add-panel)). Layout uses Quick Stack, flexbox or grid ([†](https://help.webflow.com/hc/en-us/articles/33961242149395-Flexbox-vs-grid-vs-Quick-Stack)).
- **Collaboration:** several people can edit one page since January 2026, without live cursors ([†](https://help.webflow.com/hc/en-us/articles/43232037920275-Real-time-collaboration)).
- **AI:** a site builder for up to five pages ([†](https://help.webflow.com/hc/en-us/articles/38840145286035-Build-a-site-with-Webflow-s-AI-site-builder)), plus an assistant opened from an icon.
- **3D:** a built-in element loads a Spline scene link ([source](https://webflow.com/integrations/spline)). Webflow's timeline can animate it since January 2026 ([source](https://webflow.com/updates/new-to-interactions-with-gsap-spline-actions-and-ease-visualizer)). Modelling stays in Spline.

## 4. Spline

Priced per seat ([pricing](https://spline.design/pricing)).

| Plan | Yearly billing, per month | Monthly billing | AI credits/month | What you get |
|---|---|---|---|---|
| Free | $0 | $0 | none | limited files, watermarked web exports |
| Hobby | $12 | $15 | 2,000 | unlimited files, no watermark, AI |
| Pro | $25 | $30 | 3,000 | code download, coloured GLTF, USDZ, STL, video, iOS/Android |
| Max | $60 | $70 | 10,000 | more AI |
| Enterprise | custom | custom | custom | self-hosted export, version history |

- **Terms:** no prorated refunds. Only Enterprise lists a trial.
- **Pricing page:** five plans, a comparison table split into 3D, 2D and workspace, and seven FAQs.
- **Editor** (rebuilt August 2026, [source](https://spline.design/blog/spline-v2)): left tabs for Agent, Objects and Assets; a Preview/Edit/Code switch; a tool dock; property panels; mouse orbit, zoom and pan ([source](https://docs.spline.design/doc/understanding-splines-ui/docHeqSlYK4L)). Live co-editing and comments ([†](https://docs.spline.design/sharing-collaboration-and-workspaces/real-time-collaboration-in-3-d)).
- **AI:** the Agent tab edits objects, materials, lights, cameras and events.
- **Output:** a web component or iframe link ([source](https://docs.spline.design/exporting-your-scene/web/exporting-as-spline-viewer)), or JavaScript, React, Next.js and Three.js code. It renders with WebGPU, falling back to WebGL ([source](https://docs.spline.design/exporting-your-scene/web/exporting-as-code)).
- **Scroll and mobile:** page-scroll animation needs the web component. Touch settings decide how many fingers orbit and whether a swipe scrolls the page ([source](https://docs.spline.design/exporting-your-scene/play-settings)).

## 5. Dora (closed)

| Plan | Last known price | What you got |
|---|---|---|
| Starter | $0 | Dora address, watermark, 120 AI credits |
| Basic | $14/month | own domain, no watermark |
| Pro | $25/month | more bandwidth and 3D |

- **Prices:** older figures for yearly billing ([†](https://www.dora.run/blog/10-Best-Webflow-Alternatives-for-Building-Websites)); I found no monthly rate. Plan contents: [†](https://help.dora.run/en/articles/9799186-best-use-case-for-each-dora-plan).
- **3D:** models up to 20 MB (GLB, FBX, OBJ) sat inside the page editor ([†](https://help.dora.run/en/articles/9438890-3d-model)). Scroll, timeline or cursor drove the animation ([†](https://help.dora.run/en/articles/9439113-keyframe)).
- **Closing:** a rival builder says editing stopped on 7 April 2026 and the export left out the editable project ([unverified](https://www.grigora.co/alternatives/dora-alternative/)).

## Documented weaknesses

**Official facts**
- **Text in 3D:** canvas content "is not exposed to accessibility tools as semantic HTML is" ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/canvas)). Spline now lets a file carry an HTML layer over the scene ([source](https://docs.spline.design/interaction-states-events-and-actions/code-tab)).
- **3D weight:** Spline advises fewer than three lights per scene and at most three embeds per page ([source](https://docs.spline.design/exporting-your-scene/how-to-optimize-your-scene)). Framer says Spline embeds can slow a site ([source](https://www.framer.com/help/articles/site-optimization/)).
- **STUDIO rendering:** pages were assembled in the browser until a June 2026 change ([source](https://help.studio.design/en/articles/15444819-how-studio-design-publishes-your-site)). In STUDIO's own test, moving and tuning raised mobile Lighthouse from 63 to 100 ([source](https://studio.design/ja/whats-new/site-speed-up-release)).
- **Languages:** STUDIO's help page, dated October 2024, says it has no built-in multilingual support ([source](https://help.studio.design/en/articles/9317101-can-i-create-a-multilingual-site-with-studio)).
- **Lock-in:** STUDIO has no HTML export ([source](https://help.studio.design/en/articles/8864939-html-in-studio-design)). Framer's help pages contradict each other ([no](https://www.framer.com/help/articles/can-i-export-my-website-to-html-and-self-host-it/), [yes](https://www.framer.com/help/articles/porting-your-data-from-framer/)). Webflow's code export omits CMS content.
- **Security:** a 2026 breach at STUDIO left 947,355 account records accessible. Investigators couldn't establish whether data was taken ([source](https://studio.design/ja/whats-new/unauthorized-access-2026-10-report)).

**Opinions and third-party tests**
- **Framer:** 1.6/5 from 160 Trustpilot reviews, with October–December 2026 complaints about price and AI credits ([source](https://au.trustpilot.com/review/framer.com)). G2 shows about 4.5/5 ([†](https://www.g2.com/products/Framer/reviews)).
- **Webflow:** a forum user said in May 2026 that monthly plans rose 30% but yearly ones under 10% ([source](https://community.webflow.com/ask-answer/post/new-webflow-pricing-PjX2RrHZflY3QVX)). Capterra's 2026 page lists the learning curve as a top complaint ([†](https://www.capterra.com/p/136159/Webflow)).
- **STUDIO:** mid-2026 ITreview posts mention slow pages, a heavy editor and no page-by-page publishing ([†](https://www.itreview.jp/products/studio/reviews)).
- **Spline:** a test from about 2024 measured 17.9 seconds of desktop CPU time for a simple scene ([†](https://webdesign.tutsplus.com/how-to-optimize-spline-3d-scenes-for-speed-and-core-web-vitals--cms-108749a)). In November 2025 one developer raised Lighthouse from 30 to 90 by delaying Spline loading ([source](https://dev.to/tolumen/optimizing-web-performance-how-lazy-loading-spline-assets-took-our-build-from-30-to-90-in-4ne2)).
- **Core Web Vitals, August 2026:** 71.2% of Webflow and 70.6% of Framer mobile sites passed, by a third-party calculation ([source](https://quasa.io/stories/webflow-vs-framer-speed-is-nearly-a-tie-but-exit-options-are-not)).

## What a competitor should do

1. **Put real 3D editing inside the page editor.** Dora did, and it's gone. Webflow depends on Spline, Framer on Spline or add-ons, and STUDIO has nothing native.
2. **Let customers leave with pages, CMS content and 3D files.** STUDIO has no HTML export, Webflow's omits CMS content, and Dora's closure shows the risk.
3. **Keep all text as server-rendered HTML above the 3D.** Canvas hides it from assistive technology, and STUDIO switched for speed and SEO.
4. **Show a live 3D budget and warn before publishing.** Spline's limits sit in its docs and export panel.
5. **Load a still image first, then start 3D as it scrolls into view.** Delayed loading took one site from 30 to 90.
6. **On phones, make swipes scroll the page and offer an image instead of 3D.** Spline leaves this to a setting. STUDIO's scroll effects can only be zeroed on mobile, not removed.
7. **Include Japanese, English and Korean site versions in the first paid plan.** STUDIO has none built in, Framer charges $20 per language, and Webflow starts at $9/month.
8. **Offer the editor in Korean and handle Japanese and Korean typography.** STUDIO's editor lists only Japanese and English ([†](https://help.studio.design/en/articles/1949488-changing-language)). Framer users pair Japanese fonts through a plugin ([†](https://www.framer.com/marketplace/plugins/type-bridge/)).
9. **Make every paid plan beat Free in every row.** Pages fall from 50 to 2 on STUDIO Mini, and from 1,000 to 30 on Framer Basic.
10. **Charge one local-currency price per site, editors included, with monthly and yearly side by side.** Webflow stacks site, workspace and seat fees. I couldn't find Framer's monthly price on its own page.
11. **Show the AI cost before each run and never block manual editing.** Webflow publishes no rate per action ([†](https://help.webflow.com/hc/en-us/articles/51060121155347-Webflow-AI-credits)), and Framer reviewers complain about credits.
12. **Launch with two-factor login and a 14-day refund.** STUDIO added two-factor login only after its breach and gives no refunds. Webflow gives 14 days.

## What I couldn't check

- **dora.run** doesn't resolve from this session. A Japanese site couldn't reach it on 13 November 2026 either ([source](https://aipicks.jp/mag/dora-ai-guide-2026)), so it's probably offline. To check it directly, the domain must be allowed in the session's network settings.
- **Blocked pages:** Webflow's Help Center, G2 and Capterra refused the page reader.
- **Not found:** measured frame rates, Reddit threads, whether Dora's published text was real HTML, or how STUDIO handles in-place text editing.
- **Table check marks:** the page reader drops some, so recheck any single feature row before quoting it publicly.
