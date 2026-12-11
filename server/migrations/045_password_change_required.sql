-- Akun org_admin yang diprovision super admin menerima sandi awal yang belum pernah dipilih sendiri.
-- Flag ini memaksa rotasi sekali; akun lama dan jalur pembuatan lain tetap false secara default.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS password_change_required boolean NOT NULL DEFAULT false;
