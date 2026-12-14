CREATE TABLE `deal_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deal_groups_name` ON `deal_groups` (`name`);--> statement-breakpoint
ALTER TABLE `deals` ADD `group_id` text REFERENCES deal_groups(id);--> statement-breakpoint
CREATE INDEX `idx_deals_group` ON `deals` (`group_id`);