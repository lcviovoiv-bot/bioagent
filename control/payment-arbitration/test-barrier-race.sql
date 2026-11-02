\set ON_ERROR_STOP on
UPDATE payment_arb.payment_history_barrier SET completed=true,inventory_digest='inventory',reviewer='reviewer';
