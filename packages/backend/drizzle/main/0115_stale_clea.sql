CREATE TABLE `analysis_item_categories` (
	`code` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`memo` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `analysis_item_category_items` (
	`category_code` text NOT NULL,
	`item_id` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`category_code`, `item_id`),
	FOREIGN KEY (`category_code`) REFERENCES `analysis_item_categories`(`code`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `analysis_item_category_items_item_idx` ON `analysis_item_category_items` (`item_id`);--> statement-breakpoint
CREATE TABLE `inventory_cost_closings` (
	`month` text PRIMARY KEY NOT NULL,
	`closed_by` text NOT NULL,
	`closed_at` integer NOT NULL,
	`memo` text
);
--> statement-breakpoint
CREATE TABLE `item_monthly_costs` (
	`month` text NOT NULL,
	`item_id` text NOT NULL,
	`method` text DEFAULT 'MONTHLY_AVERAGE' NOT NULL,
	`opening_quantity` real DEFAULT 0 NOT NULL,
	`opening_value` integer DEFAULT 0 NOT NULL,
	`purchase_quantity` real DEFAULT 0 NOT NULL,
	`purchase_value` integer DEFAULT 0 NOT NULL,
	`closing_quantity` real DEFAULT 0 NOT NULL,
	`closing_value` integer DEFAULT 0 NOT NULL,
	`unit_cost` real,
	`calculated_at` integer NOT NULL,
	PRIMARY KEY(`month`, `item_id`, `method`),
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `item_monthly_costs_item_month_idx` ON `item_monthly_costs` (`item_id`,`month`);--> statement-breakpoint
CREATE TABLE `item_opening_costs` (
	`item_id` text PRIMARY KEY NOT NULL,
	`unit_cost` real NOT NULL,
	`source` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sales_invoice_items_invoice_idx` ON `sales_invoice_items` (`sales_invoice_id`);--> statement-breakpoint
CREATE INDEX `sales_invoice_items_item_idx` ON `sales_invoice_items` (`item_id`);--> statement-breakpoint
CREATE INDEX `sales_invoices_status_date_idx` ON `sales_invoices` (`status`,`invoice_date`);--> statement-breakpoint
CREATE INDEX `sales_order_items_order_idx` ON `sales_order_items` (`sales_order_id`);--> statement-breakpoint
CREATE INDEX `sales_orders_status_date_idx` ON `sales_orders` (`status`,`order_date`);--> statement-breakpoint
CREATE INDEX `order_items_order_idx` ON `order_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `orders_status_date_idx` ON `orders` (`status`,`order_date`);--> statement-breakpoint
CREATE INDEX `stock_transactions_item_created_idx` ON `stock_transactions` (`item_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `purchase_recognition_items_recognition_idx` ON `purchase_recognition_items` (`purchase_recognition_id`);--> statement-breakpoint
CREATE INDEX `purchase_recognition_items_item_idx` ON `purchase_recognition_items` (`item_id`);--> statement-breakpoint
CREATE INDEX `purchase_recognitions_status_date_idx` ON `purchase_recognitions` (`status`,`recognition_date`);--> statement-breakpoint
CREATE INDEX `billing_headers_billing_date_idx` ON `billing_headers` (`billing_date`);--> statement-breakpoint
CREATE INDEX `billing_items_header_idx` ON `billing_items` (`billing_header_id`);