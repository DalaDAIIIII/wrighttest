/**
 * Deterministic requirement-to-knowledge matching for the MCP server. The MCP server holds no language
 * model, so this module only does literal term matching: it never decides whether a scenario is testable,
 * it only tells the assistant which knowledge features already cover parts of a requirement and which
 * parts still need browser exploration.
 */

export type RequirementFeature = {
  id: string;
  name: string;
  description?: string;
  aliases?: string[];
  requiresAuth?: boolean;
  template?: { steps?: unknown[]; requiresAuth?: boolean };
  validation?: { valid?: boolean };
};

export type RequirementPage = {
  id: string;
  name: string;
  url?: string;
  requiresAuth?: boolean;
  aliases?: string[];
  features?: RequirementFeature[];
};

export type RequirementMatch = {
  pageId: string;
  pageName: string;
  featureId: string;
  featureName: string;
  matchedTerms: string[];
  templateSteps: number;
  valid: boolean;
  requiresAuth: boolean;
  existingCheckId: string | null;
};

export type RequirementAnalysis = {
  matches: RequirementMatch[];
  unmatchedSegments: string[];
  matchedSegments: number;
  totalSegments: number;
};

const CJK_PATTERN = /[\u3400-\u9fff]/;
const SEGMENT_SPLIT_PATTERN = /[\r\n;；。!?！？,，、|]+/;
const MAX_SEGMENTS = 40;
const SEGMENT_MIN_LENGTH = 2;
const SEGMENT_MAX_LENGTH = 80;

function normalize(value: string) {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function minimumTermLength(term: string) {
  // Two CJK characters already name a feature; shorter Latin fragments produce accidental matches.
  return CJK_PATTERN.test(term) ? 2 : 3;
}

function usableTerms(terms: Array<string | undefined>) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const term of terms) {
    if (typeof term !== 'string') continue;
    const normalized = normalize(term);
    if (normalized.length < minimumTermLength(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

/** Split a requirement into the scenario-sized fragments a person would read as separate statements. */
export function segmentRequirement(requirement: string): string[] {
  const segments: string[] = [];
  const seen = new Set<string>();
  for (const raw of requirement.split(SEGMENT_SPLIT_PATTERN)) {
    const segment = raw.replace(/\s+/g, ' ').trim();
    if (segment.length < SEGMENT_MIN_LENGTH || segment.length > SEGMENT_MAX_LENGTH) continue;
    const key = normalize(segment);
    if (seen.has(key)) continue;
    seen.add(key);
    segments.push(segment);
    if (segments.length >= MAX_SEGMENTS) break;
  }
  return segments;
}

export function analyzeRequirement(input: {
  requirement: string;
  pages: RequirementPage[];
  existingChecks?: Array<{ testId: string; featureId: string }>;
}): RequirementAnalysis {
  const haystack = normalize(input.requirement);
  const segments = segmentRequirement(input.requirement);
  const existingByFeature = new Map<string, string>();
  for (const check of input.existingChecks ?? []) {
    if (!check || typeof check.featureId !== 'string' || typeof check.testId !== 'string') continue;
    if (!existingByFeature.has(check.featureId)) existingByFeature.set(check.featureId, check.testId);
  }

  const matches: RequirementMatch[] = [];
  for (const page of input.pages) {
    for (const feature of page.features ?? []) {
      const terms = usableTerms([feature.name, ...(feature.aliases ?? [])]);
      const matchedTerms = terms.filter((term) => haystack.includes(term));
      if (matchedTerms.length === 0) continue;
      matches.push({
        pageId: page.id,
        pageName: page.name,
        featureId: feature.id,
        featureName: feature.name,
        matchedTerms,
        templateSteps: Array.isArray(feature.template?.steps) ? feature.template.steps.length : 0,
        valid: feature.validation?.valid !== false,
        requiresAuth: Boolean(feature.template?.requiresAuth ?? feature.requiresAuth ?? page.requiresAuth),
        existingCheckId: existingByFeature.get(feature.id) ?? null
      });
    }
  }

  matches.sort((left, right) => {
    if (right.matchedTerms.length !== left.matchedTerms.length) return right.matchedTerms.length - left.matchedTerms.length;
    if (left.pageName !== right.pageName) return left.pageName.localeCompare(right.pageName);
    return left.featureName.localeCompare(right.featureName);
  });

  const matchedFeatureTerms = matches.flatMap((match) => match.matchedTerms);
  const unmatchedSegments = segments.filter((segment) => {
    const normalized = normalize(segment);
    return !matchedFeatureTerms.some((term) => normalized.includes(term));
  });

  return {
    matches,
    unmatchedSegments,
    matchedSegments: segments.length - unmatchedSegments.length,
    totalSegments: segments.length
  };
}
