// One resolution rule for business cards, details and initial editing defaults.
function businessCopy(initiative, profile) {
  return { summary: profile?.summary ?? initiative.summary ?? '', description: profile?.description ?? '' };
}
module.exports = { businessCopy };
