CREATE TABLE `asset_drafts` (
	`asset_id` text NOT NULL,
	`draft_id` text NOT NULL,
	`expires_at` text NOT NULL,
	PRIMARY KEY(`asset_id`, `draft_id`),
	FOREIGN KEY (`asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `asset_drafts_expiration` ON `asset_drafts` (`expires_at`);