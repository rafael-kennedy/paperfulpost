ALTER TABLE "requests" DROP CONSTRAINT "requests_imb";
ALTER TABLE "requests" DROP COLUMN "imb_digits";
DROP SEQUENCE "imb_serial";
