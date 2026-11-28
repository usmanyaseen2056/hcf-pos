-- A category's detail can be required: every product of the category must fill it in.
ALTER TABLE "CategoryAttribute" ADD COLUMN "isRequired" BOOLEAN NOT NULL DEFAULT false;
