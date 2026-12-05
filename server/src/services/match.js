/*
  Stand-in for the AI matching (FR-S3 / FR-AI2), same rules as the front-end (src/lib/match.js).
  Points for major, skills overlap, preferred city, preferred training type and academic level.
   - students only see a label ("Strong match" / "Good match"), never the score
   - listings that exclude the student's major/level rank lower and never get "Strong match"
*/

export const MATCH_LABEL = { STRONG: 'Strong match', GOOD: 'Good match' }

export function isEligible(student, listing) {
  const majorOk = !listing.majors?.length || listing.majors.includes(student.major)
  const levelOk = !listing.academicLevels?.length || listing.academicLevels.includes(student.academicLevel)
  return majorOk && levelOk
}

// internal score, never sent to clients
export function scoreListing(student, listing) {
  let score = 0
  if (listing.majors?.includes(student.major)) score += 35
  const skills = new Set((student.skills ?? []).map((s) => s.toLowerCase()))
  const overlap = (listing.skills ?? []).filter((s) => skills.has(s.toLowerCase())).length
  score += Math.min(overlap, 4) * 10
  if (student.preferredCities?.includes(listing.city)) score += 10
  if (student.preferredTypes?.includes(listing.trainingType)) score += 10
  if (listing.academicLevels?.includes(student.academicLevel)) score += 5
  if (!isEligible(student, listing)) score -= 40
  return score
}

// [{ listing, label }] best first; the caller passes only listings the student can still apply to
export function recommendListings(student, listings, limit = 10) {
  return listings
    .map((listing) => ({ listing, score: scoreListing(student, listing) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ listing, score }) => ({
      listing,
      label: score >= 60 && isEligible(student, listing) ? MATCH_LABEL.STRONG : MATCH_LABEL.GOOD,
    }))
}
