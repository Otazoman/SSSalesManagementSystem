ALTER TABLE `payment_disbursements` ADD `adjustment_amount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payment_disbursements` ADD `adjustment_reason` text;