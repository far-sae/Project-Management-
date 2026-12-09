import { Link } from "react-router-dom";
import { TaskCalendarLogo } from "@/components/brand/TaskCalendarLogo";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legalBrand";

const Footer = () => {
  return (
    <footer className="border-t border-border py-12">
      <div className="mx-auto w-full max-w-[90rem] px-5 sm:px-8 lg:px-12">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-8 mb-12">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <TaskCalendarLogo sizeClass="h-7 w-7" />
              <span className="text-lg font-semibold tracking-tight text-foreground">TaskCalendar</span>
            </div>
            <p className="text-base text-muted-foreground leading-relaxed">
              One place for projects, sales, agreements, invoices, email, calls, social media and HR.
            </p>
          </div>

          <div>
            <h4 className="mb-4 text-base font-semibold text-foreground">Product</h4>
            <ul className="space-y-2 text-base text-muted-foreground">
              <li><a href="/#product" className="hover:text-foreground transition-colors">Product</a></li>
              <li><a href="/#how" className="hover:text-foreground transition-colors">How it works</a></li>
              <li><a href="/#pricing" className="hover:text-foreground transition-colors">Pricing</a></li>
              <li><a href="/#faq" className="hover:text-foreground transition-colors">Questions</a></li>
            </ul>
          </div>

          <div>
            <h4 className="mb-4 text-base font-semibold text-foreground">Company</h4>
            <ul className="space-y-2 text-base text-muted-foreground">
              <li>
                <Link to="/about" className="hover:text-foreground transition-colors">
                  About
                </Link>
              </li>
              <li>
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="hover:text-foreground transition-colors"
                >
                  Contact
                </a>
              </li>
              <li>
                <Link to="/contracts-info" className="hover:text-foreground transition-colors">
                  Contracts
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="mb-4 text-base font-semibold text-foreground">Legal</h4>
            <ul className="space-y-2 text-base text-muted-foreground">
              <li>
                <Link to="/privacy" className="hover:text-foreground transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/cookies" className="hover:text-foreground transition-colors">
                  Cookie Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-foreground transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-border pt-8 text-center text-base text-muted-foreground">
          © {new Date().getFullYear()} TaskCalendar. All rights reserved.
        </div>
      </div>
    </footer>
  );
};

export default Footer;
