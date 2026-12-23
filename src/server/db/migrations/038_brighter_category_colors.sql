-- The tan and brown seeded colors, brightened to go with the cooler theme.
-- Only where the color is still the original, so a color the user picked stays.
UPDATE categories SET color = '#F08A5D' WHERE name = 'Food' AND color = '#E7A875';
UPDATE categories SET color = '#F2A13B' WHERE name = 'Shopping' AND color = '#DCB87A';
UPDATE categories SET color = '#8FA3B8' WHERE name = 'Bills & Utilities' AND color = '#B8A98F';
UPDATE categories SET color = '#9CCB5A' WHERE name = 'Cash & ATM' AND color = '#DBC27F';
UPDATE categories SET color = '#5E9BE0' WHERE name = 'Home' AND color = '#D3A96F';
UPDATE categories SET color = '#F0725A' WHERE name = 'Coffee & Cafes' AND color = '#A57B5B';
UPDATE categories SET color = '#F4C542' WHERE name = 'Kids & Childcare' AND color = '#E5D080';
