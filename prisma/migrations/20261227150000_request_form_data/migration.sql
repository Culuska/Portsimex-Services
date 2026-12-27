-- Order details typed on a service request (the service-specific form),
-- kept until a manager approves and the job opens with them.
ALTER TABLE "service_request_lines" ADD COLUMN "formData" JSONB NOT NULL DEFAULT '{}';
