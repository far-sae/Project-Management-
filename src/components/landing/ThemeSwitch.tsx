import { Moon, Sun } from "lucide-react";
import { useOptionalTheme } from "@/context/ThemeContext";
import { cn } from "@/lib/utils";

/**
 * Light or night, one press. What it is set to is the app's own theme, so it
 * is kept for the next visit and after logging in. Where the page is shown
 * without the app's theme around it, the switch is simply not there.
 */
export const ThemeSwitch = ({ className }: { className?: string }) => {
  const theme = useOptionalTheme();
  if (!theme) return null;
  const night = theme.resolvedMode === "dark";
  return (
    <button
      type="button"
      onClick={() => theme.setMode(night ? "light" : "dark")}
      aria-label={night ? "Switch to light mode" : "Switch to night mode"}
      title={night ? "Light mode" : "Night mode"}
      className={cn(
        "grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border text-foreground",
        "transition-[background-color,transform] duration-150 ease-out hover:bg-secondary active:scale-[0.94]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {night ? <Sun className="h-[18px] w-[18px]" aria-hidden="true" /> : <Moon className="h-[18px] w-[18px]" aria-hidden="true" />}
    </button>
  );
};

export default ThemeSwitch;
