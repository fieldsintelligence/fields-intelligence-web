import type { Metadata } from "next";
import { Founder } from "@/components/Founder";
import { Hero } from "@/components/Hero";
import { HowItWorksTeaser } from "@/components/HowItWorksTeaser";
import { Problem } from "@/components/Problem";
import { UseCases } from "@/components/UseCases";
import { BlogSection } from "@/components/BlogSection";

export const metadata: Metadata = {
  robots: {
    index: true,
    follow: true,
  },
};

export default function Home() {
  return (
    <>
      <Hero />
      <Problem />
      <HowItWorksTeaser />
      <UseCases />
      <BlogSection />
      <Founder />
    </>
  );
}
