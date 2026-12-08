export const listingComplete = `b.onboarding_completed = 1 AND trim(b.address) <> '' AND trim(b.locality) <> '' AND trim(b.city) <> '' AND trim(b.state) <> '' AND length(b.pin_code) = 6 AND trim(ml.headline) <> ''`;
export const publicListing = `b.approval_status = 'approved' AND b.deleted_at IS NULL AND ml.is_published = 1 AND (${listingComplete})`;
