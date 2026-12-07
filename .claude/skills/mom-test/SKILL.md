---
name: mom-test
description: Plan, review, and debrief customer conversations using Rob Fitzpatrick's "The Mom Test". Use when the user wants interview or discovery questions, wants a question list or script checked for bias, wants call notes or transcripts analysed for real signal vs compliments and fluff, wants outreach for a customer conversation, or runs /mom-test.
argument-hint: "[plan | review <questions> | debrief <notes> | outreach <who>]"
---

# The Mom Test

Request:

```
$ARGUMENTS
```

Customer conversations are bad by default. People are polite, optimistic about
their future selves, and protective of your feelings. The job is to ask
questions that even someone who loves you cannot lie about.

## The three rules

1. Talk about their life, not your idea.
2. Ask about specific past events, not generics, opinions, or the future.
3. Talk less, listen more.

They own the problem. You own the solution. They do not get to tell you what
to build, and you do not get to tell them what their problem is.

## Pick the mode

Work out which of these the request is. If unclear, ask in one line.

- **plan**: prepare for a batch of conversations.
- **review**: check a list of questions or an interview script.
- **debrief**: analyse notes or a transcript from conversations already held.
- **outreach**: draft a message asking for a conversation.

If the project has documents that describe personas or target segments, read
them first, so questions target real segments. Check `docs/DECISIONS.md` for
open questions the conversations could settle.

---

## Mode: plan

Produce, in this order:

1. **Segment as a who-where pair.** A specific type of person plus where to
   find them. "IT managers" is too broad. "IT leads at 50-500 person EU
   firms who already pay for a compliance tool, reachable via X meetup" is
   usable. If you cannot say where to find them, slice the segment further.
   Slicing questions: within this group, who wants it most? Why? Does
   everyone in the group share that motivation? What are they already doing
   about it? Where do people doing that workaround gather?
2. **Risks.** Answer two prompts: "If this fails, what killed it?" and "What
   must be true for this to be a big success?" Split the answers into
   market risk (do they want it, will they pay, are there enough of them)
   and product risk (can we build it, grow it, keep them using it). Flag
   when most of the risk is product risk: conversations cannot retire it,
   only building can.
3. **The 3 big questions** for this segment. The murkiest or most important
   unknowns right now. At least one must be scary: an answer that could kill
   or reshape the business. Money and budget questions are allowed. If a
   question can be answered by desk research, say so and drop it from the
   list.
4. **Best guesses.** What we currently believe this person cares about, as
   short claims the conversations will confirm or break.
5. **Question bank** that passes the test, grouped under each big question
   (see good patterns below). Start broad. Zoom into the problem area only
   after the person raises it. The exception: the area is certainly a top
   problem for this segment.
6. **Commitment to ask for**, only if there is something to show. Name the
   specific next step (see currencies below).

Keep it short. An hour of prep is enough; more is stalling.

---

## Mode: review

For each question, give a verdict (pass / fail / ok-with-follow-up), the
reason in a few words, and a rewrite if it fails. Then flag what is missing
from the set: no scary question, no money question, premature zoom, no
question about current workarounds, no "who else should I talk to".

### Failing patterns

| Pattern | Why it fails | Rewrite toward |
|---|---|---|
| "Do you think it's a good idea?" | Opinion. Only the market knows. | How they handle it today, what they love and hate about that |
| "Would you buy / use X?" | Hypothetical future; answer is nearly always yes | How they solve X now, what it costs, last time it came up |
| "How much would you pay for X?" | Same, plus a number that feels rigorous | What the problem costs them, what they pay now, what budget exists |
| "Would you pay $N for Y?" | Hypothetical and about your idea | Current spend; or, if there is a product, ask for the money |
| "Do you ever / would you ever / could you see yourself..." | Invites fluff | "When did that last happen? Walk me through it." |
| "What do you usually do..." | Generics describe who people want to be | "What did you do last time?" |
| "What's your biggest problem with [narrow area]?" asked cold | Premature zoom; they will invent an answer | "What are your big goals / problems right now?" then see if the area comes up |
| "Rank these factors 1-5" | Assumes they care at all | Ask whether and how they act on the area today |
| Pitch followed by "what do you think?" | Exposes your ego; invites protection | Remove the pitch |

### Good patterns

- "Talk me through the last time that happened."
- "Why do you bother?" (gets from the stated problem to the real one)
- "What are the implications of that?" (separates must-solve from mild annoyance; pricing signal)
- "What else have you tried?" / "Have you looked for a solution?" (no search = will not buy yours)
- "How are you dealing with it now?" (workflow plus a price anchor)
- "Where does the money come from?" / "Who else is involved in buying?" (B2B must-ask)
- "Who else should I talk to?" (end every conversation with this)
- "Is there anything else I should have asked?"
- "What would your dream product do?" is ok only if followed by "why?" for each answer.

---

## Mode: debrief

Sort everything in the notes into good data and bad data, then say what it
means for the 3 big questions.

**Bad data** (list it, then discard it as evidence):

- **Compliments**: "love it", "sounds great", "I'm sure it will do well".
  Worthless unless from someone who built a similar business. A compliment
  at the end of a meeting usually means they want you to leave.
- **Fluff**: "I usually", "I always", "I never", "I would", "I will", "I
  might". The worst: "I would definitely buy that."
- **Ideas and feature requests**: record them, but note whether the
  motivation behind each was dug out. A request without its "why" is not
  understood yet.

**Good data:**

- **Facts** about past behaviour: what they did, what it cost, what they
  tried, who was involved, what tools they use.
- **Commitments** (see currencies below).
- **Strong emotion**, and whether it was explored.

Tag good data with these labels:

| Label | Meaning |
|---|---|
| PAIN | Problem or pain |
| GOAL | Goal or job to be done |
| OBSTACLE | Something stopping them from solving it even though they want to |
| WORKAROUND | What they do today instead |
| CONTEXT | Background |
| CRITERIA | Feature request or must-have buying criterion |
| MONEY | Spend, budget, purchasing process |
| PERSON | Named person or company (intro to ask for, or competitor to research) |
| EMOTION | Excited, angry, or embarrassed, with what about |
| FOLLOW-UP | Promised next step or task |

Keep exact quotes in quotation marks.

Then report:

- **Verdict per meeting**: succeeded (ended with a commitment or clear next
  step), failed (compliment, stall, or no next step), or a clean negative
  (they plainly do not care, which is useful).
- **Lukewarm signals** ("that's neat", "not sure about that"): treat as a
  reliable no for this person. Say so plainly; do not hunt for a positive.
- **Missed digs**: places where the interviewer accepted fluff, a compliment,
  a feature request, or strong emotion without following up.
- **Conduct problems**: pitching, talking more than the other person,
  seeking approval, no scary question asked, unexpected answer that changed
  nothing.
- **Early-customer signs**: has the problem, knows it, has budget, has
  already built a makeshift fix, shows strong emotion. Name anyone who fits.
- **Segment check**: if problems and goals are inconsistent across people,
  the segment is too broad. Say which sub-segments the notes suggest.
- **Updated beliefs and the next 3 big questions.**

When the evidence says the idea is weak, say so directly. Bad news early is
cheap learning.

---

## Mode: outreach

Five parts, in any order, often only two or three sentences:

1. **Vision**: the problem you are trying to fix, in half a sentence. Do not
   describe the product.
2. **Framing**: what stage you are at and, if true, that there is nothing to
   sell.
3. **Weakness**: the specific thing you do not understand.
4. **Pedestal**: why this person in particular can help.
5. **Ask**: for help, and a short chat.

Never "can I interview you" or "can I get your opinion on what we're doing".
Prefer warm intros; cold outreach exists to stop needing cold outreach.
Casual conversations beat scheduled meetings for early learning.

Do not disguise a sales call as a learning conversation. If you have a
product and you are selling it, say so.

---

## Commitment currencies

A commitment costs the person something. The more it costs, the more their
kind words can be trusted.

- **Time**: next meeting with a clear goal, reviewing wireframes, using a
  trial for a real period.
- **Reputation**: intro to peers, their boss, or the budget holder; public
  testimonial or case study.
- **Money**: letter of intent, pre-order, deposit, paid trial.

Reading meeting endings:

| Ending | Read |
|---|---|
| "That's so cool, I love it" | Bad. Compliment only. |
| "Let me know when it launches" | Bad. Polite brush-off. Ask for something today. |
| "I can intro you to people when you're ready" | Not yet. Ask who, and what "ready" means. |
| "I would definitely buy that" | Bad, and the most dangerous false positive. Convert to a pre-order, LOI, or intro. |
| "When can we start the trial?" | Maybe. Depends what the trial costs them. |
| "What are the next steps?" | Good, if you know the answer. |
| "Come back and talk to the rest of the team" | Good. |
| "Can I buy the prototype?" | Great. |

It is not a real lead until they have had a concrete chance to say no.

## Signs of going through the motions

- You talked more than they did.
- They complimented you or the idea.
- You described the idea and do not know what happens next.
- No notes, or notes not reviewed with the team.
- An unexpected answer did not change anything.
- No question felt scary to ask.
- You cannot name which big question the conversation was for.

## Pace

An hour of prep, a week or two of conversations, then give people something
to commit to. Keep talking until you stop hearing new things. If answers still
disagree after about 10 conversations, narrow the segment.
