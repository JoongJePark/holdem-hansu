# Holdem Hansu · 홀덤 한 수

Holdem Hansu is a Korean-language poker study app on Toss. Each daily lesson asks for three postflop decisions. In the first two, the board, pot and action stay the same while the learner's cards change. After both answers, the app shows why those two hands play differently. [Open the live app on Toss](https://tossminiapp.com/d/holdem-hansu)

On the flop below, both hands face a 3 BB bet. The seven-ten of spades can call with straight and flush draws. The pair of sixes folds under the same assumptions.

![The released app compares 7♠ 10♠, which can call 3 BB, with 6♣ 6♦, which folds.](screenshots/pair-comparison.png)

## Run a decision locally

With Node.js 22 or later, run these commands in the cloned repository. Both use only Node's standard library and the source in this repo.

```sh
node examples/river-decision.mjs
npm test
```

The example uses a small, hand-authored river situation. With 15 BB in the pot and 5 BB to call, it enumerates four possible opponent hands under two sets of weights. The public example and the released app use the same card evaluator and answer classifier.

| Learner's hand | Call EV with 10% bluffs | Call EV with 20% bluffs | Answer across both ranges |
| --- | ---: | ---: | --- |
| A♥ A♣ | +10 BB | +11 BB | Call |
| 6♥ 6♦ | −3 BB | −1 BB | Fold |

Folding has an expected value (EV) of 0 BB at this decision. The result applies to the specific board, bet and opponent hands in the example.

## How the app grades answers

The 0.13.0 release, published on December 1, 2026, contains 750 decisions. For each decision, six solver results cover three input ranges at two computation budgets. An answer earns credit if its expected value falls within 0.02 big blinds of the best modeled action in every result. A wrong answer must lose at least 0.10 big blinds in every result. Questions with an option between those thresholds are excluded. This gives 451 questions with one accepted answer and 299 that accept several. [Release verification](release/0.13.0/verification.json) · [Question audit](release/0.13.0/bank-audit.json)

Before rollout, 361 tests passed against the full product. The test command above runs 32 tests against the modules published here, independently of the Toss SDK and production question bank.

| Source | What it does |
| --- | --- |
| [Answer classifier](src/engine/answer-robustness.js) | Compares each option against every modeled action across the specified results. |
| [Daily hand pairing](src/paired-hands.js) | Matches two hands at the same decision with different accepted answers and rotates previously seen hands. |
| [Lesson state](src/hand-session.js) | Resumes interrupted sessions and preserves the first-attempt score. |
| [Mistake review](src/mistake-review.js) | Brings missed questions back on a later day and tracks retries separately. |

<details>
<summary>See a next-day review question in the released app</summary>

<img src="screenshots/review-question.png" width="310" alt="Korean review screen showing a flop decision with an optional action history and solve assumptions.">

</details>
