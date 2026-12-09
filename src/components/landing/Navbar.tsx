import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TaskCalendarLogo } from "@/components/brand/TaskCalendarLogo";
import { Menu, Moon, Sun, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useTheme } from "@/context/ThemeContext";

// The parts of the homepage. "/#part" so the links also work from the other
// public pages (About, Privacy…) that carry this menu.
const navLinks = [
  { label: "Product", href: "/#product" },
  { label: "How it works", href: "/#how" },
  { label: "Pricing", href: "/#pricing" },
  { label: "Questions", href: "/#faq" },
];

/** Light or night, one press. What it is set to is kept for the next visit, and for the app after logging in. */
const ThemeSwitch = () => {
  const { resolvedMode, setMode } = useTheme();
  const night = resolvedMode === "dark";
  return (
    <button
      type="button"
      onClick={() => setMode(night ? "light" : "dark")}
      aria-label={night ? "Switch to light mode" : "Switch to night mode"}
      title={night ? "Light mode" : "Night mode"}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border text-foreground transition-[background-color,transform] duration-150 ease-out hover:bg-secondary active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {night ? <Sun className="h-[18px] w-[18px]" aria-hidden="true" /> : <Moon className="h-[18px] w-[18px]" aria-hidden="true" />}
    </button>
  );
};

const Navbar = () => {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <nav aria-label="Main" className="fixed inset-x-0 top-0 z-50 border-b border-border bg-background">
      <div className="mx-auto flex h-[4.5rem] w-full max-w-[90rem] items-center justify-between gap-6 px-5 sm:px-8 lg:px-12">
        <Link to="/" className="flex shrink-0 items-center gap-2">
          <TaskCalendarLogo sizeClass="h-9 w-9" />
          <span className="text-xl font-semibold tracking-tight text-foreground">TaskCalendar</span>
        </Link>

        <div className="hidden items-center gap-9 md:flex">
          {navLinks.map((link) => (
            <a
              key={link.label}
              href={link.href}
              className="text-base text-muted-foreground transition-colors hover:text-foreground"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <ThemeSwitch />
          <Button size="lg" variant="ghost" className="hidden rounded-full px-5 text-base md:inline-flex" asChild>
            <Link to="/login">Log in</Link>
          </Button>
          <Button size="lg" className="hidden rounded-full px-6 text-base md:inline-flex" asChild>
            <Link to="/signup">Start free</Link>
          </Button>
          <button
            type="button"
            className="grid h-10 w-10 place-items-center rounded-full text-foreground hover:bg-secondary md:hidden"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-border bg-background px-4 pb-4 sm:px-8 md:hidden">
          <div className="flex flex-col">
            {navLinks.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="border-b border-border/60 py-3 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <div className="flex flex-col gap-2 pt-4">
              <Button variant="outline" asChild>
                <Link to="/login" onClick={() => setMobileOpen(false)}>Log in</Link>
              </Button>
              <Button asChild>
                <Link to="/signup" onClick={() => setMobileOpen(false)}>Start free</Link>
              </Button>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
};

export default Navbar;
