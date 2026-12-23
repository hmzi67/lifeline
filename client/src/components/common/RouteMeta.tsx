import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const DEFAULT_DESCRIPTION =
  "Lifeline gives you personalized workout, diet and fasting plans, with water, sleep and progress tracking, all in one app.";

// shortcut: titles are set in the browser only, so crawlers that don't run JS still see index.html; prerender/SSR if that matters.
const PAGES: Record<string, { title: string; description: string }> = {
  "/": { title: "LifeLine – Workout, Diet & Fasting Plans in One App", description: DEFAULT_DESCRIPTION },
  "/blog": {
    title: "Blog – LifeLine",
    description: "Practical tips on fitness, nutrition, sleep and mindful living from the LifeLine team.",
  },
  "/pricing": {
    title: "Pricing – LifeLine",
    description: "Compare LifeLine plans and pick the subscription that fits your fitness and nutrition goals.",
  },
  "/business": {
    title: "LifeLine for Business",
    description: "Bring LifeLine's workout, diet and wellbeing plans to your team.",
  },
  "/affiliate": {
    title: "Affiliate Program – LifeLine",
    description: "Join the LifeLine affiliate program and earn by sharing personalized fitness and diet plans.",
  },
  "/contact": { title: "Contact – LifeLine", description: "Get in touch with the LifeLine team for help or questions." },
  "/careers": { title: "Careers – LifeLine", description: "See the open positions at LifeLine and apply online." },
  "/support": { title: "Support – LifeLine", description: "Help with your LifeLine account, subscription and app." },
  "/app": {
    title: "LifeLine App",
    description: "Download LifeLine for personalized workouts, diet and fasting plans, and sleep and water tracking.",
  },
  "/analytics": {
    title: "Fitness Band – LifeLine",
    description: "The LifeLine fitness band tracks your heart rate, sleep and steps.",
  },
  "/privacy": { title: "Privacy Policy – LifeLine", description: "How LifeLine collects, uses and protects your data." },
  "/terms": { title: "Terms and Conditions – LifeLine", description: "The terms for using LifeLine's website and app." },
  "/terms-and-conditions": {
    title: "Terms and Conditions – LifeLine",
    description: "The terms for using LifeLine's website and app.",
  },
  "/cookies": { title: "Cookie Policy – LifeLine", description: "How LifeLine uses cookies and how you can control them." },
  "/cookie-policy": {
    title: "Cookie Policy – LifeLine",
    description: "How LifeLine uses cookies and how you can control them.",
  },
  "/copyright": { title: "Copyright Policy – LifeLine", description: "LifeLine's copyright policy and how to report infringement." },
  "/delete-account": { title: "Delete Account – LifeLine", description: "How to delete your LifeLine account and data." },
  "/login": { title: "Log in – LifeLine", description: DEFAULT_DESCRIPTION },
  "/signup": { title: "Sign up – LifeLine", description: DEFAULT_DESCRIPTION },
};

/** Updates the existing <title> and description tag from index.html, so a page never ends up with two. */
export const setPageMeta = (title: string, description: string) => {
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", description);
};

const RouteMeta = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    const page = PAGES[pathname.replace(/\/+$/, "") || "/"];
    setPageMeta(page?.title ?? "LifeLine", page?.description ?? DEFAULT_DESCRIPTION);
  }, [pathname]);

  return null;
};

export default RouteMeta;
