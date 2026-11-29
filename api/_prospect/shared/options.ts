/**
 * The fixed lists Find leads chooses from, shared by the page and the server.
 * Nothing here holds the Apollo key.
 */

/** Apollo's words for how senior a person is. */
export const SENIORITIES = ["owner", "founder", "c_suite", "partner", "vp", "head", "director", "manager", "senior", "entry", "intern"] as const;

/** Company sizes as Apollo writes them: the smallest and the largest number of people, with a comma. */
export const COMPANY_SIZES = ["1,10", "11,50", "51,200", "201,500", "501,1000", "1001,5000", "5001,1000000"] as const;

/** How many people one page of results can show. */
export const PER_PAGE_OPTIONS = [25, 50, 100] as const;

/**
 * Industry names as Apollo's search takes them: the exact name, in small
 * letters. Apollo matches the whole name only, so a name that is not on its
 * list finds nobody. These are the industry names Apollo shows for companies.
 */
export const INDUSTRIES = [
  "accounting", "airlines/aviation", "apparel & fashion", "architecture & planning", "automotive", "banking", "biotechnology",
  "building materials", "business supplies & equipment", "chemicals", "civil engineering", "commercial real estate",
  "computer & network security", "computer games", "computer hardware", "computer networking", "computer software", "construction",
  "consumer electronics", "consumer goods", "consumer services", "cosmetics", "design", "e-learning", "education management",
  "electrical/electronic manufacturing", "entertainment", "environmental services", "events services", "facilities services",
  "farming", "financial services", "food & beverages", "food production", "furniture", "government administration", "graphic design",
  "health, wellness & fitness", "higher education", "hospital & health care", "hospitality", "human resources", "import & export",
  "individual & family services", "industrial automation", "information services", "information technology & services", "insurance",
  "internet", "investment banking", "investment management", "law practice", "legal services", "leisure, travel & tourism",
  "logistics & supply chain", "luxury goods & jewelry", "machinery", "management consulting", "maritime", "market research",
  "marketing & advertising", "mechanical or industrial engineering", "media production", "medical devices", "medical practice",
  "mental health care", "mining & metals", "nonprofit organization management", "oil & energy", "online media",
  "outsourcing/offshoring", "packaging & containers", "pharmaceuticals", "photography", "plastics", "primary/secondary education",
  "printing", "professional training & coaching", "public relations & communications", "publishing", "real estate",
  "renewables & environment", "research", "restaurants", "retail", "security & investigations", "semiconductors", "sports",
  "staffing & recruiting", "telecommunications", "textiles", "transportation/trucking/railroad", "utilities",
  "venture capital & private equity", "veterinary", "warehousing", "wholesale", "wine & spirits", "wireless", "writing & editing",
] as const;

// ── People Data Labs (docs.peopledatalabs.com, canonical values) ────────────

/** The area of work a job is in: People Data Labs' job_title_role values. */
export const PDL_ROLES = [
  "advisory", "analyst", "creative", "education", "engineering", "finance", "fulfillment", "health", "hospitality", "human_resources",
  "legal", "manufacturing", "marketing", "operations", "partnerships", "product", "professional_service", "public_service", "research",
  "sales", "sales_engineering", "support", "trade", "unemployed",
] as const;

/** Company sizes as People Data Labs writes them. */
export const PDL_SIZES = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5001-10000", "10001+"] as const;

/** People Data Labs' industry names, exactly as its search takes them. */
export const PDL_INDUSTRIES = [
  "accounting", "airlines/aviation", "alternative dispute resolution", "alternative medicine", "animation", "apparel & fashion",
  "architecture & planning", "arts and crafts", "automotive", "aviation & aerospace", "banking", "biotechnology", "broadcast media",
  "building materials", "business supplies and equipment", "capital markets", "chemicals", "civic & social organization", "civil engineering",
  "commercial real estate", "computer & network security", "computer games", "computer hardware", "computer networking", "computer software",
  "construction", "consumer electronics", "consumer goods", "consumer services", "cosmetics", "dairy", "defense & space", "design",
  "e-learning", "education management", "electrical/electronic manufacturing", "entertainment", "environmental services", "events services",
  "executive office", "facilities services", "farming", "financial services", "fine art", "fishery", "food & beverages", "food production",
  "fund-raising", "furniture", "gambling & casinos", "glass, ceramics & concrete", "government administration", "government relations",
  "graphic design", "health, wellness and fitness", "higher education", "hospital & health care", "hospitality", "human resources",
  "import and export", "individual & family services", "industrial automation", "information services", "information technology and services",
  "insurance", "international affairs", "international trade and development", "internet", "investment banking", "investment management",
  "judiciary", "law enforcement", "law practice", "legal services", "legislative office", "leisure, travel & tourism", "libraries",
  "logistics and supply chain", "luxury goods & jewelry", "machinery", "management consulting", "maritime", "market research",
  "marketing and advertising", "mechanical or industrial engineering", "media production", "medical devices", "medical practice",
  "mental health care", "military", "mining & metals", "motion pictures and film", "museums and institutions", "music", "nanotechnology",
  "newspapers", "non-profit organization management", "oil & energy", "online media", "outsourcing/offshoring", "package/freight delivery",
  "packaging and containers", "paper & forest products", "performing arts", "pharmaceuticals", "philanthropy", "photography", "plastics",
  "political organization", "primary/secondary education", "printing", "professional training & coaching", "program development",
  "public policy", "public relations and communications", "public safety", "publishing", "railroad manufacture", "ranching", "real estate",
  "recreational facilities and services", "religious institutions", "renewables & environment", "research", "restaurants", "retail",
  "security and investigations", "semiconductors", "shipbuilding", "sporting goods", "sports", "staffing and recruiting", "supermarkets",
  "telecommunications", "textiles", "think tanks", "tobacco", "translation and localization", "transportation/trucking/railroad", "utilities",
  "venture capital & private equity", "veterinary", "warehousing", "wholesale", "wine and spirits", "wireless", "writing and editing",
] as const;
