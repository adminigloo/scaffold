import type { Metadata } from "next";
import { CallToAction } from "@/components/marketing/CallToAction";
import { Faq } from "@/components/marketing/Faq";
import { Hero } from "@/components/marketing/Hero";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { Outcomes } from "@/components/marketing/Outcomes";
import { PlansTeaser } from "@/components/marketing/PlansTeaser";
import { ReviewsSlot } from "@/components/marketing/ReviewsSlot";
import { SignupSlot } from "@/components/marketing/SignupSlot";
import { isSignedIn } from "@/components/marketing/viewer";
import { metadataFor, SITE_NAME } from "@/seo";

/**
 * The landing page, for business owners (create-app 0.36): what it does for
 * them, three outcomes, how it works in three steps, the plans, and the
 * questions they ask before signing up.
 *
 * THE RUNNING ORDER AND NOTHING ELSE. Every word is in src/marketing-copy.ts
 * — the one file a project edits to speak its trade — and each section is its
 * own file, so reordering the page is moving a line and dropping a section is
 * deleting one. Product screenshots appear by themselves once they're saved
 * in public/screenshots/ (SCREENSHOTS in src/marketing-copy.ts names them).
 *
 * WHERE THE ORIENTATION PAGE WENT. In a project generated without a marketing
 * site, `/` is the developer's file map. This page takes `/` instead, and the
 * generator writes that one to `/setup/start`, beside the other developer
 * surface.
 *
 * Someone already signed in is offered "Go to your dashboard", not "Get
 * started" — the header's sign-in check, asked once more here.
 *
 * TWO SLOTS (create-app 0.49), each generated in two variants: the review
 * quotes (with --reviews, and nothing below two approved reviews) and the
 * "join the list" form (with --signups; its words in src/signups.ts).
 */
/**
 * Its own canonical, set here rather than inherited (metadata merges field by
 * field down the tree, so a canonical in the root layout would be adopted by
 * every page that did not override it — a whole site claiming to be `/`), and
 * the site's share card and description (create-app 0.40: src/seo.ts's
 * `metadataFor`).
 */
export const metadata: Metadata = metadataFor({ path: "/", title: SITE_NAME });

export default async function Home() {
  const signedIn = await isSignedIn();
  return (
    <>
      <Hero signedIn={signedIn} />
      <Outcomes />
      <HowItWorks />
      <ReviewsSlot />
      <PlansTeaser />
      <Faq />
      <SignupSlot />
      <CallToAction signedIn={signedIn} />
    </>
  );
}
