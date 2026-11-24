import { About } from "@/components/sections/About";
import { Apps } from "@/components/sections/Apps";
import { Contact } from "@/components/sections/Contact";
import { ContestArchive } from "@/components/sections/ContestArchive";
import { HallOfFame } from "@/components/sections/HallOfFame";
import { Hero } from "@/components/sections/Hero";
import { Join } from "@/components/sections/Join";
import { Programs } from "@/components/sections/Programs";
import { Story } from "@/components/sections/Story";
import { Team } from "@/components/sections/Team";
import { upcomingContests } from "@/lib/upcoming";

// The page is static, but rebuilt in the background at most once an hour
// so the "NEXT ROUNDS" list (read from the Arena) stays fresh without waking it often.
export const revalidate = 3600;

/** The whole site is this one page; each section lives in src/components/sections/. */
export default async function Home() {
  const upcoming = await upcomingContests(5);

  return (
    <>
      <Hero />
      <div className="mx-auto max-w-6xl space-y-24 px-4 py-16">
        <About />
        <Programs />
        <Apps upcoming={upcoming} />
        <HallOfFame />
        <Story />
        <Team />
        <ContestArchive />
        <Join />
        <Contact />
      </div>
    </>
  );
}
