---
"@adminigloo/site-assistant": patch
---

Three things a replay and a live run found in 0.4.0, each fixed narrowly (made-up figures: $2,500 builds and starters, $150 a month upkeep; every example below is written for the package's tests, not taken from a recorded reply):

- **The visitor's own "N grand", said back in a refusal, stays.** With `publishedFigures` set, 0.4.0 read every "N grand" as a price, so an honest refusal that says the visitor's own amount back went as `price` and the price line stood in for it ("I can't put a figure on it, under three grand or otherwise.", "...so it couldn't tell you whether it's 2 grand territory or 20 grand", "I can't say whether the shop would take a job priced at a few grand.", and, to a visitor comparing with a freelancer's "$4k", "That's the real difference between four grand and what the shop builds"). An amount the visitor's own messages gave (by value: "$4k", "4,000", "4 grand" and "four grand" are one; "a few grand" only as "a few") now stays after a refusal to say or know, or a "whether", in its own part; as the tail of a refusal the sentence hasn't turned away from ("or otherwise"); or as one side of a gap ("the gap between", "the difference between") with no price, fit, estimate or guess word in its clause. It still goes:
  - said as a price, a fit or an estimate ("Yes, it'd come in under three grand.");
  - past a comma, a "but" or a carve-out that leaves the refusal behind ("I can't quote it exactly, but it'd be under three grand.", "I can't tell you more than that it's under three grand.", "other than", "apart from", "aside from", "besides", "except", "only that");
  - weighed as where a price lands, with no gap ("Probably lower than three grand.", "Definitely higher than three grand.", "versus", "somewhere between");
  - said as what the visitor would pay ("It's your call whether you want to pay three grand for it.");
  - with a guess after it ("..., but it probably is");
  - and whenever the visitor never gave it.
- **The starting prices after a colon start.** "The only figures I have are the starting ones: $2,500 for a starter, plus upkeep from $150 a month." went as `price` (the live "Come on, just a ballpark." answer was left a flat refusal by it, not by "grand"). After "the starting ones:", "starting prices:" or "starting prices are:" a figure now starts its price, and what the colon follows is read as the figure's own clause, so "Other shops' starting prices: $2,500" and "The starting prices next year: $2,500" still go, and so does "Upkeep next year: from $150 a month".
- **A starting price's name before "sheet", "list", "table", "page", "file", "tab" or "column" isn't read.** A sentence about who fills in "your starting price sheet" for "your build" went as `figure_tied`; the generic names and `startingPriceNames` now skip a thing that holds prices.

All three are read only with `publishedFigures` set: without them the golden of 923 strings under seven inputs each still matches 0.3.0 byte for byte. Model and vendor names are read exactly as in 0.4.0.

Known issue: naming another AI product as a search engine still drops the sentence and adds the self line.

Untested on live traffic: replay recorded replies and read every answer that moves.
