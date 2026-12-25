#!/usr/bin/env node
// Writes the demo family into demo/: a made-up family over seven generations, from Bristol, Kecskemét and
// Uppsala to Ohio and on, with their lives, drawn photos, a short film, an enrichment file, an external
// tree, a correction, an addition, three research groups, and what its relatives wrote on the site.
// Everyone and everything in it is invented (the towns and the great events around them are real), and the
// pictures are drawn here (draw.mjs).
//
//   node demo/make-demo.mjs            (needs sharp; ffmpeg, or the one FFMPEG names, only to remake the film)
//
// The output is committed, so tests and `familykeeper init --demo` never run this. Many tests use the first
// people by id (I1 Thomas, I29 James, I51 Maya …): keep who they are and how they are related.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { photo, paper, figure, finish, sceneSvg, SCENES } from './draw.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = (rel, data) => { const f = path.join(HERE, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const json = (rel, data) => out(rel, JSON.stringify(data, null, 2) + '\n');

// ---------- places ----------
const PLACES = {
  bristol: ['Bristol, Gloucestershire, England', 51.4545, -2.5879], clifton: ['Clifton, Bristol, England', 51.4637, -2.6196], bath: ['Bath, Somerset, England', 51.3811, -2.359],
  liverpool: ['Liverpool, Lancashire, England', 53.4084, -2.9916], london: ['London, England', 51.5074, -0.1278],
  kecskemet: ['Kecskemét, Hungary', 46.9062, 19.6913], szeged: ['Szeged, Csongrád, Hungary', 46.253, 20.1414], budapest: ['Budapest, Hungary', 47.4979, 19.0402], hamburg: ['Hamburg, Germany', 53.5511, 9.9937],
  uppsala: ['Uppsala, Sweden', 59.8586, 17.6389], sigtuna: ['Sigtuna, Sweden', 59.6173, 17.7236], gavle: ['Gävle, Sweden', 60.6749, 17.1413], gothenburg: ['Gothenburg, Sweden', 57.7089, 11.9746], stockholm: ['Stockholm, Sweden', 59.3293, 18.0686],
  newyork: ['New York, USA', 40.7128, -74.006], cleveland: ['Cleveland, Ohio, USA', 41.4993, -81.6944], akron: ['Akron, Ohio, USA', 41.0814, -81.519], toledo: ['Toledo, Ohio, USA', 41.6528, -83.5379], columbus: ['Columbus, Ohio, USA', 39.9612, -82.9988],
  sandusky: ['Sandusky, Ohio, USA', 41.4489, -82.708], detroit: ['Detroit, Michigan, USA', 42.3314, -83.0458], chicago: ['Chicago, Illinois, USA', 41.8781, -87.6298], seattle: ['Seattle, Washington, USA', 47.6062, -122.3321], boston: ['Boston, Massachusetts, USA', 42.3601, -71.0589],
  europe: ['Europe', 50, 15, 'country'], etaples: ['Étaples, France', 50.5146, 1.6405], normandy: ['Normandy, France', 49.18, -0.37, 'area'], korea: ['Korea', 37.5, 127.5, 'country'], france: ['France', 46.6, 2.4, 'country'],
};
const at = (k) => { if (!k) return null; if (!PLACES[k]) throw new Error(`no place ${k}`); return PLACES[k][0]; };

// ---------- people ----------
// [sex, given, surname, birth, birthplace, death, place of death, events, more]
// An event: 'TAG date @place = value', each part optional but the tag. more: { about, note, nick, source, www, uid }
const P = {
  // the first generation
  I1: ['M', 'Thomas', 'Hartwell', '21 FEB 1842', 'bristol', '28 JUL 1914', 'bristol',
    ['EDUC 1849 @bristol = National school', 'OCCU 1863 @bristol = carpenter', 'RESI 1871 @bristol = Redcliffe', 'RESI 1881 @clifton = 4 Albion Terrace', 'OCCU 1888 @clifton = master carpenter', 'BURI 1 AUG 1914 @bristol'],
    { about: 'Thomas Hartwell learned his trade from his uncle and was his own master at forty-six. He built most of the staircases on Albion Terrace, and it was said in Clifton that a Hartwell stair never creaked.\n\nHe kept a diary from 1880 on: the weather, the price of oak, and what the children said at dinner. William, the eldest, left for America in 1895. Thomas wrote to him on the first Sunday of every month until the week he died.',
      note: 'The diary was in three volumes. The second is missing; it is said to be in a cousin\'s attic.', www: 'https://example.org/hartwell/thomas',
      source: ['Census of England and Wales, 1881 (made up)', 'Clifton, piece 2461, folio 12'] }],
  I2: ['F', 'Mary Ellen', 'Price', '16 JUL 1845', 'bath', '5 FEB 1917', 'bristol', ['OCCU 1864 @bath = dressmaker', 'BURI 9 FEB 1917 @bristol'],
    { about: 'Mary Ellen came from a family of Bath hatters. She sewed for half of Clifton, and cut her daughters\' dresses from what was left over.' }],
  I3: ['M', 'Ferenc', 'Varga', 'BET 1847 AND 1849', 'szeged', '11 NOV 1921', 'kecskemet', ['RESI 1872 @kecskemet', 'OCCU 1875 @kecskemet = miller', 'BURI NOV 1921 @kecskemet'],
    { about: 'Ferenc never knew his birthday: the church book of his parish was lost in a flood. He celebrated on the day the first new flour came off the stones.' }],
  I4: ['F', 'Erzsébet', 'Kovács', '9 APR 1851', 'kecskemet', '26 JUN 1933', 'kecskemet', ['OCCU 1880 @kecskemet = baker', 'BURI JUN 1933 @kecskemet']],
  I5: ['M', 'Lars', 'Lindqvist', '26 DEC 1846', 'uppsala', '23 JAN 1905', 'uppsala', ['OCCU 1871 @uppsala = sawmill worker', 'OCCU 1885 @uppsala = boatbuilder', 'BURI JAN 1905 @uppsala'],
    { about: 'Lars worked at the sawmill until he had put aside enough planks to build a boat, then built boats for other people.' }],
  I6: ['F', 'Karin', 'Berg', '22 APR 1849', 'sigtuna', '18 NOV 1931', 'uppsala', ['OCCU 1870 @uppsala = weaver']],
  // the second: three families, two of them losing children to America
  I7: ['M', 'William', 'Hartwell', '22 MAY 1867', 'clifton', '5 SEP 1941', 'cleveland',
    ['BAPM 9 JUN 1867 @clifton', 'RESI 1881 @clifton = 4 Albion Terrace', 'OCCU 1885 @bristol = carpenter', 'EMIG 14 MAR 1895 @liverpool', 'IMMI 24 MAR 1895 @newyork', 'OCCU 1896 @cleveland = pattern maker', 'NATU 6 OCT 1902 @cleveland', 'RESI 1910 @cleveland = Detroit Avenue', 'BURI 8 SEP 1941 @cleveland'],
    { about: 'William left Bristol at twenty-seven with his father\'s second-best planes and an address in Cleveland that turned out to be a bakery. The baker rented him the room upstairs.\n\nA year later a young woman from Hungary came to ask for work at the counter. They had about forty words in common. They married the day after Christmas in 1898.', uid: 'B6F1C2D4E5A64F3E9A1B2C3D4E5F6A7B' }],
  I8: ['F', 'Alice', 'Hartwell', '3 MAR 1870', 'clifton', '11 NOV 1951', 'bath', ['OCCU 1892 @bristol = schoolteacher', 'EVEN 17 JUN 1911 @london = Marched for the vote', 'RESI 1921 @bath'],
    { about: 'Alice taught at the same school for thirty-eight years. In June 1911 she took the train to London with a banner she had sewn herself, and her mother pretended not to know.' }],
  I9: ['M', 'George', 'Hartwell', '24 NOV 1875', 'clifton', '2 FEB 1949', 'bristol', ['OCCU 1893 @bristol = railway porter', 'OCCU 1912 @bristol = station master', 'BURI FEB 1949 @bristol']],
  I10: ['F', 'Mary', 'Hartwell', '9 OCT 1879', 'clifton', '30 APR 1963', 'bath', ['OCCU 1903 @bristol = nurse', 'MILI FROM 1915 TO 1919 @etaples = Nurse at a field hospital', 'RESI 1921 @bath'],
    { about: 'Mary nursed at Étaples for four winters and never spoke of it. When she died, eleven letters from soldiers\' mothers were found in her sewing box, answered and tied with tape.' }],
  I11: ['M', 'Gábor', 'Varga', '7 DEC 1873', 'kecskemet', '19 MAR 1950', 'kecskemet', ['OCCU 1899 @kecskemet = miller']],
  I12: ['F', 'Anna', 'Varga', '1 MAY 1876', 'kecskemet', '17 OCT 1958', 'cleveland',
    ['OCCU 1892 @kecskemet = seamstress', 'EMIG 2 MAY 1896 @hamburg', 'IMMI 16 MAY 1896 @newyork', 'OCCU 1896 @cleveland = shop assistant', 'NATU 6 OCT 1902 @cleveland', 'RESI 1910 @cleveland = Detroit Avenue', 'BURI 20 OCT 1958 @cleveland'],
    { about: 'Anna crossed from Hamburg alone, the day after her twentieth birthday, with a feather quilt and her mother\'s recipe for poppy-seed roll. She went to the first bakery she could smell.\n\nThe roll has been on the table every Christmas since. The recipe says "flour, enough".' }],
  I13: ['M', 'János', 'Varga', '23 JUN 1878', 'kecskemet', '1916', null, ['OCCU 1900 @kecskemet = blacksmith', 'MILI 1915 @europe = Infantry'], { note: 'Fell in the First World War; the place is not known.' }],
  I14: ['M', 'István', 'Varga', '12 AUG 1885', 'kecskemet', '3 DEC 1962', 'szeged', ['OCCU 1908 @szeged = photographer', 'RESI 1920 @szeged'],
    { about: 'István bought a camera with his share of the mill and travelled the villages with it on a cart. The Hungarian pictures in this album are his.' }],
  I15: ['M', 'Olof', 'Lindqvist', '1 JUN 1871', 'uppsala', '8 AUG 1946', 'gavle', ['OCCU 1892 @uppsala = printer', 'RESI 1898 @gavle', 'OCCU 1901 @gavle = shopkeeper']],
  I16: ['F', 'Ingrid', 'Lindqvist', '25 JUL 1875', 'uppsala', '14 MAY 1960', 'uppsala', ['OCCU 1902 @uppsala = midwife'], { note: 'Twin of Gustav.' }],
  I17: ['M', 'Gustav', 'Lindqvist', '25 JUL 1875', 'uppsala', 'OCT 1903', 'gavle', ['OCCU 1895 @gavle = fisherman'], { note: 'Twin of Ingrid. Lost with his boat in the October storm.' }],
  I18: ['F', 'Astrid', 'Lindqvist', '4 MAY 1879', 'uppsala', '27 JAN 1966', 'seattle', ['OCCU 1899 @stockholm = seamstress', 'EMIG 9 SEP 1904 @gothenburg', 'IMMI 21 SEP 1904 @newyork', 'RESI 1905 @seattle', 'OCCU 1909 @seattle = boarding-house keeper'],
    { about: 'Astrid did not stop when she reached America. She took the train until there was sea again, and opened a boarding house in Seattle for people who had done the same.' }],
  // the third
  I19: ['F', 'Harriet', 'Okafor', '4 JAN 1876', 'bristol', '21 AUG 1955', 'bristol', ['OCCU 1897 @bristol = milliner']],
  I20: ['F', 'Harriet', 'Hartwell', '3 JUN 1901', 'clifton', '12 DEC 1989', 'bath', ['OCCU 1925 @bristol = librarian', 'RESI 1950 @bath']],
  I21: ['M', 'William', 'Hartwell', '28 JAN 1904', 'clifton', '24 NOV 1940', 'bristol', ['OCCU 1928 @bristol = clerk'], { note: 'A fire warden, killed on duty on the first night of the raids.' }],
  I22: ['F', 'Astrid', 'Norling', '22 DEC 1872', 'uppsala', '4 JAN 1898', 'uppsala', []],
  I23: ['F', 'Sigrid', 'Lindqvist', '13 MAR 1894', 'uppsala', '2 AUG 1987', 'akron',
    ['EDUC 1914 @stockholm = Nursing school', 'EMIG 20 MAY 1921 @gothenburg', 'IMMI 31 MAY 1921 @newyork', 'OCCU 1922 @akron = nurse', 'RESI 1930 @akron = Maple Street', 'NATU 12 APR 1928 @akron'],
    { about: 'Sigrid lost her mother before she was four and grew up with her grandmother Karin, who taught her to weave and to answer back. She was a ward sister at twenty-five, and an American at thirty-four.\n\nShe lived to ninety-three and wrote to Uppsala every week. The letters she got back filled a trunk; the one she wrote on the boat was returned to her by her brother in 1960.', nick: 'Siri' }],
  I24: ['M', 'Gustav', 'Lindqvist', '27 DEC 1897', 'uppsala', '6 OCT 1971', 'stockholm', ['OCCU 1920 @uppsala = journalist', 'RESI 1930 @stockholm']],
  I25: ['M', 'George', 'Hartwell', '6 SEP 1899', 'cleveland', '14 MAR 1972', 'akron',
    ['MILI 1918 @france = US Army', 'OCCU 1920 @akron = machinist', 'RESI 1930 @akron = Maple Street', 'BURI 17 MAR 1972 @akron'],
    { about: 'George built tyre moulds in Akron for forty-four years and a sailing boat in the garage for eleven. When it was finished it was a hand\'s breadth wider than the door.\n\nThe door is still missing. The boat is in the film from Lake Erie.' }],
  I26: ['M', 'Robert', 'Hartwell', '2 OCT 1901', 'cleveland', '19 JUL 1979', 'toledo', ['OCCU 1922 @cleveland = electrician', 'RESI 1929 @toledo']],
  I27: ['M', 'Walter', 'Hartwell', '26 APR 1903', 'cleveland', '8 JAN 1969', 'toledo', ['OCCU 1925 @toledo = accountant']],
  I28: ['M', 'Frank', 'Hartwell', '14 MAR 1907', 'cleveland', '30 SEP 1992', 'chicago', ['OCCU 1927 @chicago = trumpet player', 'RESI 1934 @chicago', 'MILI FROM 1943 TO 1945 = Army band'],
    { about: 'Frank left home with a trumpet at nineteen, and led the Lakeside Six from 1931 until the war. He never married; he said he had been asked twice, but never during a slow number.' }],
  // the fourth
  I29: ['M', 'James', 'Hartwell', '19 JUN 1926', 'akron', '3 APR 2009', 'toledo',
    ['MILI FROM 1944 TO 1946 @normandy = US Army, engineers', 'EDUC 1950 @columbus = History, Ohio State', 'OCCU 1951 @toledo = teacher', 'RESI 1955 @toledo'],
    { about: 'James taught history in Toledo for thirty-five years and began every first lesson with the same question: "Where did they come from?" The family tree on this site started as his answer, on the back of a roll of wallpaper.' }],
  I30: ['F', 'Joan', 'Hartwell', '4 MAR 1930', 'akron', '21 MAY 2021', 'columbus', ['OCCU 1951 @columbus = nurse']],
  I31: ['M', 'Robert', 'Hartwell', '6 FEB 1934', 'akron', null, null, ['EDUC 1956 @columbus = Engineering', 'OCCU 1957 @detroit = engineer', 'RESI 1975 @akron']],
  I32: ['F', 'Lucille', 'Duval', '26 APR 1905', 'cleveland', '15 FEB 1990', 'toledo', ['OCCU 1926 @cleveland = telephone operator']],
  I33: ['F', 'Susan', 'Hartwell', '6 JAN 1930', 'toledo', '9 SEP 2015', 'akron', ['OCCU 1950 @akron = secretary']],
  I34: ['M', 'Paul', 'Hartwell', '9 MAR 1932', 'toledo', '28 OCT 2004', 'toledo', ['OCCU 1958 @toledo = glass blower']],
  I35: ['F', 'Ruth', 'Berg', '4 OCT 1904', 'akron', '17 JUN 1998', 'toledo', ['OCCU 1926 @akron = bookkeeper']],
  I36: ['M', 'Daniel', 'Hartwell', '9 FEB 1930', 'toledo', '12 FEB 1951', 'korea', ['MILI 1950 @korea = US Army'], { note: 'Killed in action, three days after he turned twenty-one.' }],
  I37: ['M', 'Michael', 'Hartwell', '6 OCT 1933', 'toledo', '1 MAR 2011', 'chicago', ['OCCU 1955 @toledo = bus driver', 'RESI 1972 @chicago']],
  I38: ['F', 'Dorothy', 'Brooks', '24 JAN 1928', 'toledo', '2 DEC 2016', 'toledo', ['OCCU 1950 @toledo = librarian']],
  // the fifth
  I39: ['M', 'James', 'Hartwell', '7 JUL 1955', 'toledo', null, null, ['EDUC 1977 @columbus = Civil engineering', 'OCCU 1978 @akron = bridge engineer', 'RESI 1985 @toledo'], { nick: 'Jim' }],
  I40: ['M', 'Daniel', 'Hartwell', '19 APR 1958', 'toledo', null, null, ['OCCU 1980 @columbus = carpenter', 'RESI 1985 @columbus'], { about: 'Daniel works with a jack plane that Thomas Hartwell bought in Bristol in 1863.' }],
  I41: ['M', 'Paul', 'Novak', '5 AUG 1929', 'columbus', '23 JAN 1999', 'columbus', ['OCCU 1950 @columbus = baker']],
  I42: ['M', 'Peter', 'Novak', '28 AUG 1957', 'columbus', null, null, ['OCCU 1984 @seattle = pilot', 'RESI 1986 @seattle']],
  I43: ['F', 'Sarah', 'Novak', '14 OCT 1962', 'columbus', null, null, ['OCCU 1986 @chicago = journalist']],
  I44: ['F', 'Nancy', 'Miller', '21 NOV 1936', 'columbus', null, null, ['OCCU 1959 @detroit = teacher']],
  I45: ['M', 'Peter', 'Hartwell', '27 DEC 1961', 'detroit', null, null, ['OCCU 1985 @akron = electrician']],
  I46: ['F', 'Julie', 'Hartwell', '15 NOV 1965', 'detroit', null, null, ['OCCU 1990 @boston = marine biologist']],
  I47: ['M', 'David', 'Kovács', '25 JUN 1928', 'akron', '10 AUG 2001', 'akron', ['OCCU 1948 @akron = steelworker']],
  I48: ['M', 'Andrew', 'Kovács', '6 MAY 1956', 'akron', null, null, ['OCCU 1980 @akron = nurse']],
  I49: ['F', 'Laura', 'Kovács', '14 JUN 1959', 'akron', null, null, ['OCCU 1983 @cleveland = violinist']],
  I50: ['F', 'Ellen', 'Price', '6 APR 1957', 'toledo', null, null, ['OCCU 1980 @toledo = doctor']],
  // the sixth and the seventh
  I51: ['F', 'Maya', 'Hartwell', '12 MAR 1983', 'toledo', null, null, ['EDUC 2006 @boston = Architecture', 'OCCU 2009 @columbus = architect', 'RESI 2012 @columbus'], { about: 'Maya keeps this site. She found her great-great-great-grandfather\'s diary in a box marked "Christmas lights".' }],
  I52: ['F', 'Claire', 'Hartwell', '10 NOV 1986', 'toledo', null, null, ['EDUC 2010 @london = Medicine', 'RESI 2015 @clifton', 'OCCU 2016 @bristol = doctor'],
    { about: 'Claire moved to Bristol for a year in 2015 and stayed. It took her two years to notice that her street crosses Albion Terrace.' }],
  I53: ['F', 'Carol', 'Fischer', '1 DEC 1960', 'akron', null, null, ['OCCU 1984 @columbus = potter']],
  I54: ['F', 'Emma', 'Hartwell', '21 JAN 1988', 'columbus', null, null, ['OCCU 2012 @chicago = trumpet player'], { note: 'Plays Frank\'s trumpet.' }],
  I55: ['F', 'Sophie', 'Hartwell', '18 AUG 1990', 'columbus', null, null, ['OCCU 2015 @columbus = baker']],
  I56: ['F', 'Eleanor', 'Reyes', '28 JUL 1935', 'toledo', null, null, ['OCCU 1957 @toledo = seamstress']],
  I57: ['F', 'Grace', 'Coleman', '22 FEB 1938', 'chicago', null, null, ['OCCU 1960 @chicago = bus driver']],
  I58: ['F', 'Teresa', 'Hartwell', '2 NOV 1960', 'toledo', null, null, ['OCCU 1985 @toledo = lawyer']],
  I59: ['M', 'Samuel', 'Hartwell', '15 DEC 1963', 'cleveland', null, null, ['OCCU 1988 @chicago = chef']],
  I60: ['F', 'Naomi', 'Coleman', '18 MAY 1964', 'chicago', null, null, ['OCCU 1990 @chicago = photographer']],
  I61: ['M', 'Lucas', 'Bianchi', '2 OCT 1981', 'boston', null, null, ['OCCU 2008 @columbus = music teacher']],
  I62: ['F', 'Nora', 'Bianchi', '30 MAY 2014', 'columbus', null, null, []],
  I63: ['M', 'Theo', 'Bianchi', '9 FEB 2017', 'columbus', null, null, []],
  I64: ['M', 'Tom', 'Ashby', '8 JAN 1985', 'bristol', null, null, ['OCCU 2010 @bristol = boatbuilder']],
  I65: ['F', 'Iris', 'Ashby', '3 DEC 2019', 'clifton', null, null, []],
  I66: ['F', 'Maria', 'Santos', '8 MAR 1960', 'chicago', null, null, ['OCCU 1985 @akron = teacher']],
  I67: ['M', 'Leo', 'Kovács', '23 SEP 1991', 'akron', null, null, [], { note: 'Twin of Anna.' }],
  I68: ['F', 'Anna', 'Kovács', '23 SEP 1991', 'akron', null, null, ['OCCU 2016 @cleveland = genealogist'], { note: 'Twin of Leo. Named after Anna Varga.' }],
  I69: ['F', 'Mei', 'Tanaka', '8 AUG 1960', 'seattle', null, null, ['OCCU 1986 @seattle = florist']],
  I70: ['F', 'Hana', 'Novak', '17 APR 1994', 'seattle', null, null, []],
  I71: ['M', 'Henry', 'Moreau', '30 JAN 1874', 'boston', '6 JUN 1951', 'seattle', ['RESI 1903 @seattle', 'OCCU 1903 @seattle = ship\'s carpenter']],
  I72: ['F', 'Elsa', 'Moreau', '19 MAR 1910', 'seattle', '7 MAY 2001', 'seattle', ['OCCU 1935 @seattle = welder']],
  I73: ['F', 'Katalin', 'Szabó', '14 SEP 1880', 'szeged', '2 JUL 1957', 'kecskemet', []],
  I74: ['M', 'Ferenc', 'Varga', '3 JAN 1904', 'kecskemet', '29 AUG 1978', 'budapest', ['OCCU 1930 @budapest = typesetter']],
  I75: ['F', 'Ilona', 'Varga', '20 OCT 1908', 'kecskemet', '16 APR 1994', 'kecskemet', ['OCCU 1931 @kecskemet = baker']],
};

// [husband, wife, marriage, place, children, more]   more: { div, kinds: { child: adopted | step } }
const F = {
  F1: ['I1', 'I2', '2 JUN 1866', 'bristol', ['I7', 'I8', 'I9', 'I10']],
  F2: ['I3', 'I4', '15 JUL 1872', 'szeged', ['I11', 'I12', 'I13', 'I14']],
  F3: ['I5', 'I6', '16 FEB 1870', 'uppsala', ['I15', 'I16', 'I17', 'I18']],
  F4: ['I7', 'I12', '26 DEC 1898', 'cleveland', ['I25', 'I26', 'I27', 'I28']],
  F5: ['I9', 'I19', '18 DEC 1900', 'clifton', ['I20', 'I21']],
  F6: ['I15', 'I22', '23 JUN 1893', 'uppsala', ['I23', 'I24']],
  F7: ['I25', 'I23', '27 MAR 1925', 'akron', ['I29', 'I30', 'I31']],
  F8: ['I26', 'I32', '25 JUL 1928', 'cleveland', ['I33', 'I34']],
  F9: ['I27', 'I35', '28 NOV 1928', 'cleveland', ['I36', 'I37']],
  F10: ['I29', 'I38', '28 JUN 1952', 'toledo', ['I39', 'I40']],
  F11: ['I41', 'I30', '12 JUN 1954', 'columbus', ['I42', 'I43']],
  F12: ['I31', 'I44', '1 MAY 1960', 'detroit', ['I45', 'I46']],
  F13: ['I47', 'I33', '10 OCT 1953', 'akron', ['I48', 'I49']],
  F14: ['I39', 'I50', '25 JUN 1981', 'toledo', ['I51', 'I52']],
  F15: ['I40', 'I53', '24 MAR 1985', 'columbus', ['I54', 'I55']],
  F16: ['I37', 'I56', '4 JUN 1957', 'toledo', ['I58', 'I59'], { div: '9 FEB 1970', kinds: { I59: 'adopted' } }],
  F17: ['I37', 'I57', '19 AUG 1973', 'chicago', ['I60'], { kinds: { I60: 'step' } }],
  F18: [null, 'I57', null, null, ['I60']],
  F19: ['I61', 'I51', '8 SEP 2012', 'columbus', ['I62', 'I63']],
  F20: ['I64', 'I52', '17 JUL 2016', 'clifton', ['I65']],
  F21: ['I48', 'I66', '4 OCT 1986', 'akron', ['I67', 'I68']],
  F22: ['I42', 'I69', '15 SEP 1990', 'seattle', ['I70']],
  F23: ['I71', 'I18', '11 APR 1908', 'seattle', ['I72']],
  F24: ['I11', 'I73', '9 NOV 1902', 'szeged', ['I74', 'I75']],
};
const ROOT = 'I51';
const nameOf = (id) => `${P[id][1]} ${P[id][2]}`;

// ---------- photos ----------
// who: { person id: how they are drawn }; a key that is not a person ("?1") is a face nobody has named, with
// `label` what the site says about it. by: who told us, on "Who is this?".
const PHOTOS = [
  { file: 'photos/hartwell-family-1880.jpg', on: ['I1'], caption: 'The Hartwells outside 4 Albion Terrace', date: 'ca. 1880', album: 'Old prints', location: 'Clifton', look: 'sepia', scene: 'terrace',
    who: { I1: { x: 350, y: 650, h: 385, beard: 'full', top: '#3a3f4a', hat: 'bowler' }, I2: { x: 545, y: 652, h: 350, wear: 'gown', top: '#5a4a5c', hair: 'chestnut', brooch: 1, arms: 'front' }, I7: { x: 700, y: 662, h: 295, child: 1, wear: 'work', top: '#5b5140', sleeve: '#e8e0d0', hat: 'cap' }, I8: { x: 215, y: 662, h: 255, child: 1, wear: 'pinafore', top: '#6b5a78', style: 'plaits', hair: 'chestnut' }, I9: { x: 448, y: 690, h: 190, child: 1, wear: 'sailor', top: '#dcd6c8', bottom: '#44506b', shorts: 1 } } },
  { file: 'photos/varga-wedding-1872.jpg', on: ['I3', 'I4'], caption: 'Ferenc and Erzsébet on their wedding day', date: '15 July 1872', album: 'Old prints', location: 'Szeged', look: 'albumen', scene: ['studio', { colour: '#93866e' }],
    who: { I3: { x: 390, y: 668, h: 500, moustache: 1, hair: 'black', skin: 'olive', top: '#2d2a2e', flower: 1 }, I4: { x: 575, y: 670, h: 462, wear: 'wedding', top: '#f1ece0', hat: 'veil', hair: 'black', skin: 'olive', belt: '#d8cbb0', arms: 'hold', extra: ({ waist }) => [[-0.4, 0], [0.4, 0], [0, -0.35], [0, 0.3], [-0.75, 0.2], [0.75, 0.2]].map(([a, b], i) => `<circle cx="${a}" cy="${waist - 0.75 + b}" r=".36" fill="${i % 2 ? '#fff' : '#d8a49a'}"/>`).join('') } } },
  { file: 'photos/lars-boat-1890.jpg', on: ['I5', 'I17'], caption: 'Lars and young Gustav with the first boat', date: 'ca. 1890', album: 'Old prints', location: 'Uppsala', look: 'albumen', scene: 'shore',
    who: { I5: { x: 330, y: 668, h: 430, beard: 'full', hair: 'brown', wear: 'work', top: '#4c4636', sleeve: '#d9d2c0', hat: 'cap', arms: 'hips' }, I17: { x: 470, y: 676, h: 350, child: 1, wear: 'shirt', top: '#cfc6b2', bottom: '#4b4638', braces: '#5a4433', hair: 'blond' } } },
  { file: 'photos/thomas-workshop-1895.jpg', on: ['I1'], caption: 'Thomas in the workshop, the week William left', date: 'March 1895', album: 'Old prints', location: 'Bristol', look: 'sepia', scene: 'workshop', front: () => SCENES.bench(),
    who: { I1: { x: 560, y: 690, h: 480, beard: 'full', hair: 'grey', wear: 'work', top: '#4c463c', sleeve: '#ece5d6', apron: '#b9a685', arms: 'front', glasses: 1 } } },
  { file: 'photos/william-and-anna-1898.jpg', on: ['I7', 'I12'], caption: 'William and Anna, the day after Christmas', date: '26 December 1898', album: 'Ohio', location: 'Cleveland', look: 'sepia', scene: ['studio', { colour: '#877d70' }],
    who: { I7: { x: 390, y: 668, h: 505, moustache: 1, top: '#33363f', flower: 1, style: 'parted' }, I12: { x: 570, y: 668, h: 455, wear: 'gown', top: '#e6dfcf', skin: 'olive', hair: 'black', brooch: 1, arms: 'front', smile: 0.14 } } },
  { file: 'photos/varga-mill-1905.jpg', on: ['I11'], caption: 'Gábor, Katalin and little Ferenc at the mill', date: '1905', album: 'Kecskemét', location: 'Kecskemét', look: 'sepia', scene: 'mill',
    who: { I11: { x: 270, y: 668, h: 400, moustache: 1, hair: 'black', skin: 'olive', wear: 'work', top: '#3f3b35', sleeve: '#eee8da', hat: 'straw', hatColour: '#c9b27a' }, I73: { x: 420, y: 672, h: 362, wear: 'dress', long: 1, top: '#7a5564', skin: 'olive', hat: 'scarf', hatColour: '#c8bda6', apron: '#eee7d6' }, I74: { x: 535, y: 684, h: 165, child: 1, wear: 'shirt', top: '#e6dfcf', bottom: '#5a5346', shorts: 1, hair: 'black', skin: 'olive' } } },
  { file: 'photos/three-girls-1908.jpg', on: ['I4'], caption: 'From a box Erzsébet kept. Who are they?', date: 'ca. 1908', album: 'Kecskemét', location: 'Kecskemét', look: 'albumen', scene: ['studio', { colour: '#8b8474' }],
    who: { '?1': { sex: 'F', x: 300, y: 664, h: 400, wear: 'dress', long: 1, top: '#6d5a6a', style: 'bun', hair: 'brown', skin: 'olive', label: 'The tall girl on the left' }, '?2': { sex: 'F', x: 480, y: 668, h: 345, child: 1, wear: 'pinafore', top: '#74685a', style: 'plaits', hair: 'black', skin: 'olive', label: 'The girl in the apron' }, '?3': { sex: 'F', x: 650, y: 666, h: 300, child: 1, wear: 'sailor', top: '#d9d2c2', style: 'long', hair: 'blond', label: 'The youngest, in a sailor dress' } } },
  { file: 'photos/istvan-camera-1910.jpg', on: ['I14'], caption: 'István and his camera, by himself', date: '1910', album: 'Kecskemét', location: 'Szeged', look: 'sepia', scene: ['studio', { colour: '#7f7668' }], front: () => '<g transform="translate(75 0)"><g stroke="#4a3423" stroke-width="13" stroke-linecap="round"><path d="M640 420L560 690M640 420L720 690M640 420L645 700"/></g><rect x="560" y="300" width="160" height="125" rx="6" fill="#6d4a30"/><rect x="575" y="315" width="130" height="95" fill="#4a3020"/><path d="M560 312h-52v98h52M508 325h-18v72h18" fill="#2a2321"/><circle cx="488" cy="361" r="31" fill="#c9a75c"/><circle cx="488" cy="361" r="20" fill="#26313a"/></g>',
    who: { I14: { x: 400, y: 676, h: 500, moustache: 1, hair: 'black', skin: 'olive', style: 'parted', top: '#4a4038', arms: 'down', smile: 0.18 } } },
  { file: 'photos/alice-march-1911.jpg', on: ['I8'], caption: 'Alice with her banner', date: '17 June 1911', album: 'Old prints', location: 'London', look: 'sepia', scene: 'street', front: () => '<g transform="translate(90 -30)"><path d="M440 660V165M800 660V165" stroke="#5b4632" stroke-width="11"/><path d="M430 170H810" stroke="#5b4632" stroke-width="11"/><path d="M440 176H800V330L620 372L440 330Z" fill="#efe8d8"/><path d="M440 176H800V200H440Z" fill="#6b4a78"/><path d="M440 318L620 360L800 318V336L620 378L440 336Z" fill="#4f7a55"/><text x="620" y="268" font-family="Liberation Serif, serif" font-size="46" text-anchor="middle" fill="#3b2b45" letter-spacing="3">TEACHERS</text><text x="620" y="306" font-family="Liberation Serif, serif" font-size="27" text-anchor="middle" fill="#3b2b45">FOR THE VOTE</text></g>',
    who: { '?4': { sex: 'F', x: 190, y: 640, h: 370, wear: 'gown', top: '#4d5663', hat: 'picture', hatColour: '#5c5148', label: 'The friend beside Alice' }, I8: { x: 398, y: 682, h: 440, wear: 'gown', top: '#e9e3d4', hat: 'picture', hatColour: '#d9ceb4', hair: 'chestnut', sash: '#6b4a78', arms: 'out', smile: 0.12 } } },
  { file: 'photos/ohio-children-1912.jpg', on: ['I25', 'I26', 'I27', 'I28'], caption: 'The four Hartwell boys on the porch', date: '1912', album: 'Ohio', location: 'Cleveland', look: 'bw', scene: 'porch',
    who: { I25: { x: 235, y: 655, h: 350, child: 1, top: '#4b4f58', hat: 'cap', shorts: 1, bottom: '#4b4f58' }, I26: { x: 400, y: 660, h: 318, child: 1, wear: 'shirt', top: '#e2dccd', braces: '#4a3a2c', bottom: '#5d5446', shorts: 1, hair: 'black', arms: 'hips' }, I27: { x: 555, y: 662, h: 300, child: 1, wear: 'sailor', top: '#40506e', bottom: '#40506e', shorts: 1, hair: 'blond' }, I28: { x: 705, y: 668, h: 225, child: 1, wear: 'sailor', top: '#e6e0d2', bottom: '#59627a', shorts: 1, style: 'curls', smile: 0.24 } } },
  { file: 'photos/mary-etaples-1916.jpg', on: ['I10'], caption: 'Mary at Étaples', date: '1916', album: 'Old prints', location: 'Étaples', look: 'bw', scene: ['studio', { colour: '#8f9290' }], zoom: { x: 480, y: 285, k: 1.75 },
    who: { I10: { x: 480, y: 720, h: 590, wear: 'nurse', top: '#7b8794', hat: 'nurse', hair: 'chestnut', arms: 'front', smile: 0.03 } } },
  { file: 'photos/george-1918.jpg', on: ['I25'], caption: 'George, eighteen, before the troopship', date: 'July 1918', album: 'Ohio', location: 'Cleveland', look: 'bw', scene: ['studio', { colour: '#918b7e' }], zoom: { x: 480, y: 300, k: 1.8 },
    who: { I25: { x: 480, y: 720, h: 590, wear: 'uniform', top: '#7d7a5c', hat: 'garrison', hatColour: '#6d6d50', smile: 0.05 } } },
  { file: 'photos/sigrid-1921.jpg', on: ['I23'], caption: 'Sigrid on the boat', date: 'May 1921', album: 'Ohio', location: 'Gothenburg', look: 'sepia', scene: 'ship', front: () => SCENES.rail(),
    who: { I23: { x: 430, y: 700, h: 520, wear: 'dress', long: 1, top: '#4f6474', hat: 'cloche', hatColour: '#38485a', hair: 'blond', style: 'bob', smile: 0.13, extra: ({ sh, waist }) => `<rect x="1.25" y="${waist + 1.2}" width="2.3" height="1.7" rx=".12" fill="#7a4f33"/><path d="M1.9 ${waist + 1.2}v-.35h1v.35" fill="none" stroke="#4d3120" stroke-width=".16"/><path d="M-1.2 ${sh} L1.2 ${sh} L.9 ${sh + 0.55} H-.9Z" fill="#c9bfa9"/>` } } },
  { file: 'photos/robert-lucille-1928.jpg', on: ['I26', 'I32'], caption: 'Robert, Lucille and the car they left in', date: '25 July 1928', album: 'Ohio', location: 'Cleveland', look: 'bw', scene: 'road',
    who: { I26: { x: 455, y: 698, h: 410, hair: 'black', style: 'parted', top: '#2f333d', flower: 1, smile: 0.18 }, I32: { x: 590, y: 700, h: 372, wear: 'dress', top: '#f1ece1', hat: 'cloche', hatColour: '#e9e1d0', style: 'bob', hair: 'black', arms: 'wave', smile: 0.22, stockings: '#ddd3c2' } } },
  { file: 'photos/frank-lakeside-six-1934.jpg', on: ['I28'], caption: 'Frank and two of the Lakeside Six', date: '1934', album: 'Ohio', location: 'Chicago', look: 'bw', scene: 'stage', front: () => '<path d="M482 300 L590 292" stroke="#e0b64f" stroke-width="9"/><path d="M580 286 Q612 284 632 258 L636 324 Q612 300 580 299Z" fill="#e0b64f"/><rect x="512" y="294" width="54" height="26" rx="12" fill="none" stroke="#e0b64f" stroke-width="7"/><path d="M700 300 q-26 60 0 90 q-60 60 0 140 q50 30 90 0 q60 -80 0 -140 q26 -30 0 -90z" fill="#8a4b2a"/><path d="M745 180V520" stroke="#2b1a12" stroke-width="11"/>',
    who: { '?5': { sex: 'M', x: 260, y: 660, h: 420, top: '#e9e4d6', bottom: '#1f1f24', tie: '#1f1f24', skin: 'deep', hair: 'black', arms: 'hold', smile: 0.2, label: 'The drummer' }, I28: { x: 470, y: 668, h: 440, top: '#e9e4d6', bottom: '#1f1f24', tie: '#1f1f24', style: 'curls', arms: 'play', smile: 0.02 }, '?6': { sex: 'M', x: 830, y: 662, h: 425, top: '#e9e4d6', bottom: '#1f1f24', tie: '#1f1f24', hair: 'black', style: 'parted', moustache: 1, label: 'The man with the bass' } } },
  { file: 'photos/maple-street-1938.jpg', on: ['I25', 'I23'], caption: 'Maple Street: George, Sigrid, James, Joan and Bobby', date: '1938', album: 'Ohio', location: 'Akron', look: 'bw', scene: 'yard',
    who: { I25: { x: 270, y: 660, h: 395, wear: 'shirt', top: '#e6e1d5', bottom: '#5a5348', hat: 'fedora', hatColour: '#6d6457', braces: '#463a30' }, I23: { x: 420, y: 662, h: 365, wear: 'dress', top: '#7a92a8', hair: 'blond', style: 'waves', smile: 0.15 }, I29: { x: 560, y: 668, h: 300, child: 1, wear: 'shirt', top: '#c9b48a', bottom: '#5b5346' }, I30: { x: 680, y: 672, h: 235, child: 1, wear: 'dress', top: '#c96f64', style: 'plaits', hair: 'blond' }, I31: { x: 780, y: 680, h: 165, child: 1, wear: 'shirt', top: '#8fa9bf', bottom: '#4d4a46', shorts: 1, hair: 'blond', smile: 0.24 } } },
  { file: 'photos/daniel-1950.jpg', on: ['I36'], caption: 'Daniel, home on leave', date: 'August 1950', album: 'Ohio', location: 'Toledo', look: 'bw', scene: ['studio', { colour: '#86898c' }], zoom: { x: 480, y: 300, k: 1.8 },
    who: { I36: { x: 480, y: 720, h: 590, wear: 'uniform', top: '#6c7059', hat: 'peaked', hatColour: '#5c604a', hair: 'black', smile: 0.2 } } },
  { file: 'photos/novak-bakery-1955.jpg', on: ['I41', 'I30'], caption: 'Paul and Joan open the bakery', date: '1955', album: 'Ohio', location: 'Columbus', look: 'bw', scene: ['shop', { sign: 'NOVAK & HARTWELL', fill: '#7a4a3c', wares: 'bread' }],
    who: { I41: { x: 330, y: 690, h: 400, wear: 'work', top: '#eee9dc', sleeve: '#eee9dc', bottom: '#d9d3c5', apron: '#fff', arms: 'hips', style: 'parted', smile: 0.22 }, I30: { x: 640, y: 690, h: 368, wear: 'dress', top: '#8a9fb5', apron: '#f5f1e6', hair: 'blond', style: 'waves', smile: 0.22 } } },
  { file: 'photos/james-classroom-1958.jpg', on: ['I29'], caption: '"Where did they come from?"', date: '1958', album: 'Ohio', location: 'Toledo', look: 'bw', scene: 'classroom', front: () => SCENES.desk(),
    who: { I29: { x: 392, y: 700, h: 480, top: '#7a7263', bottom: '#4b463e', tie: '#5a3436', glasses: 1, style: 'parted', arms: 'out', smile: 0.2 } } },
  { file: 'photos/picnic-1962.jpg', on: ['I29', 'I38', 'I30'], caption: 'Lake Erie, the hottest day', date: 'August 1962', album: 'Summers', location: 'Sandusky', look: 'slide', scene: 'lake', front: () => SCENES.blanket(),
    who: { I29: { x: 235, y: 645, h: 355, wear: 'tee', top: '#e8e2d0', stripes: '#2f6b9a', bottom: '#8a7a58', shorts: 1, style: 'parted', arms: 'hips', glasses: 1, smile: 0.2 }, I38: { x: 385, y: 650, h: 330, wear: 'summer', top: '#e25d4f', style: 'curls', smile: 0.2 }, I30: { x: 640, y: 645, h: 335, wear: 'summer', top: '#f2c14e', style: 'waves', hair: 'blond', arms: 'wave', smile: 0.2 }, I39: { x: 770, y: 655, h: 215, child: 1, wear: 'tee', top: '#4f86c6', bottom: '#d9503f', shorts: 1, smile: 0.25 }, I40: { x: 865, y: 662, h: 175, child: 1, wear: 'tee', top: '#5aa06a', bottom: '#e9e2cd', shorts: 1, hair: 'blond', smile: 0.25 } } },
  // a deceased grandfather with grandchildren who are alive: a public build must leave it out everywhere
  { file: 'photos/george-and-grandchildren-1966.jpg', on: ['I25'], caption: 'George with Jim and Daniel on Maple Street', date: '1966', album: 'Summers', location: 'Akron', look: 'faded', scene: 'yard',
    who: { I25: { x: 440, y: 670, h: 400, old: 1, hair: 'white', style: 'bald', wear: 'casual', top: '#6d8a72', bottom: '#6b6252', smile: 0.18 }, I39: { x: 290, y: 672, h: 300, child: 1, wear: 'tee', top: '#d98a3d', stripes: '#fff', bottom: '#4d5f7a', smile: 0.2 }, I40: { x: 590, y: 674, h: 255, child: 1, wear: 'tee', top: '#c9503f', bottom: '#5b6b4c', shorts: 1, hair: 'blond', smile: 0.24 } } },
  { file: 'photos/christmas-1969.jpg', on: ['I23', 'I29'], caption: 'Christmas in Toledo', date: '25 December 1969', album: 'Summers', location: 'Toledo', look: 'faded', scene: 'living',
    who: { I29: { x: 175, y: 660, h: 400, wear: 'casual', top: '#7a3b34', bottom: '#4a4a52', style: 'parted', glasses: 1, smile: 0.2 }, I38: { x: 305, y: 662, h: 368, wear: 'summer', top: '#3f7f6d', style: 'bob', smile: 0.2 }, I23: { x: 435, y: 668, h: 335, old: 1, wear: 'dress', top: '#6b5f8a', hair: 'white', style: 'bun', glasses: 1, arms: 'front', smile: 0.2 }, I39: { x: 555, y: 672, h: 335, child: 1, wear: 'tee', top: '#d9a53d', bottom: '#5d4a3a', style: 'long', smile: 0.12 }, I40: { x: 650, y: 690, h: 275, child: 1, wear: 'tee', top: '#4f86c6', stripes: '#fff', bottom: '#5b4a3c', hair: 'blond', smile: 0.26 } } },
  { file: 'photos/michael-grace-1973.jpg', on: ['I37'], caption: 'Michael and Grace, with Naomi, Samuel and Teresa', date: '19 August 1973', album: 'Summers', location: 'Chicago', look: 'faded', scene: 'lawn',
    who: { I37: { x: 400, y: 672, h: 405, top: '#8a6a4a', bottom: '#8a6a4a', shirt: '#f2d9a5', tie: '#a2472f', hair: 'black', style: 'curls', moustache: 1, smile: 0.2 }, I57: { x: 545, y: 672, h: 372, wear: 'summer', top: '#f3ead2', skin: 'brown', hair: 'black', style: 'curls', smile: 0.24 }, I58: { x: 260, y: 676, h: 325, child: 1, wear: 'dress', top: '#d98a3d', hair: 'black', style: 'long', smile: 0.1 }, I59: { x: 665, y: 680, h: 285, child: 1, wear: 'tee', top: '#5aa06a', bottom: '#5d4a3a', skin: 'tan', hair: 'black', smile: 0.22 }, I60: { x: 765, y: 680, h: 275, child: 1, wear: 'dress', top: '#c9503f', skin: 'brown', hair: 'black', style: 'curls', smile: 0.22 } } },
  { file: 'photos/jim-ellen-1981.jpg', on: ['I39', 'I50'], caption: 'Jim and Ellen', date: '25 June 1981', album: 'Weddings', location: 'Toledo', look: 'faded', scene: 'lawn',
    who: { I39: { x: 400, y: 676, h: 425, top: '#8fa9bf', bottom: '#8fa9bf', shirt: '#fff', tie: '#5b7086', flower: 1, style: 'curls', smile: 0.22 }, I50: { x: 570, y: 676, h: 390, wear: 'wedding', top: '#fbf8f0', belt: '#e9e2d2', hat: 'veil', hair: 'red', style: 'waves', arms: 'hold', smile: 0.24, extra: ({ waist }) => [[-0.4, 0], [0.4, 0], [0, -0.35], [0, 0.3], [-0.7, 0.25], [0.7, 0.25]].map(([a, b], i) => `<circle cx="${a}" cy="${waist - 0.75 + b}" r=".35" fill="${['#f2b33d', '#fff', '#e2574c'][i % 3]}"/>`).join('') } } },
  { file: 'photos/maya-lucas-2012.jpg', on: ['I51', 'I61'], caption: 'Maya and Lucas, with Maya\'s parents, grandmother, sister and uncle', date: '8 September 2012', album: 'Weddings', location: 'Columbus', look: 'digital', scene: 'lawn',
    who: { I39: { x: 150, y: 655, h: 385, old: 1, hair: 'grey', style: 'short', top: '#4d5a6b', smile: 0.22 }, I50: { x: 265, y: 658, h: 350, old: 1, hair: 'red', style: 'bob', wear: 'summer', top: '#3f7f8a', smile: 0.22 }, I38: { x: 372, y: 664, h: 315, old: 1, hair: 'white', style: 'curls', wear: 'dress', top: '#8a6aa5', glasses: 1, smile: 0.22 }, I61: { x: 485, y: 676, h: 408, skin: 'olive', hair: 'black', style: 'curls', beard: 'short', top: '#2f3b52', flower: 1, smile: 0.2 }, I51: { x: 610, y: 676, h: 375, wear: 'wedding', top: '#fffdf8', belt: '#d9c9a0', hair: 'red', style: 'waves', arms: 'hold', smile: 0.26, extra: ({ waist }) => [[-0.4, 0], [0.4, 0], [0, -0.35], [0, 0.3]].map(([a, b], i) => `<circle cx="${a}" cy="${waist - 0.75 + b}" r=".38" fill="${['#f2b33d', '#5a86c6'][i % 2]}"/>`).join('') }, I52: { x: 735, y: 664, h: 350, wear: 'summer', top: '#e2a13d', hair: 'chestnut', style: 'long', smile: 0.24 }, I40: { x: 850, y: 658, h: 380, hair: 'grey', beard: 'full', top: '#6b5a44', tie: '#3f5a4c', smile: 0.16 } } },
  { file: 'photos/clifton-bridge-2022.jpg', on: ['I52'], caption: 'Claire, Tom and Iris, five minutes from Albion Terrace', date: 'May 2022', album: 'Summers', location: 'Clifton', look: 'digital', scene: 'bridge',
    who: { I64: { x: 390, y: 690, h: 405, wear: 'casual', top: '#35607a', bottom: '#3d4450', beard: 'short', hair: 'black', skin: 'tan', smile: 0.22 }, I52: { x: 545, y: 690, h: 375, wear: 'casual', top: '#d9a53d', bottom: '#3f5572', hair: 'chestnut', style: 'long', smile: 0.26 }, I65: { x: 660, y: 698, h: 190, child: 1, wear: 'summer', top: '#e2574c', hair: 'black', style: 'curls', skin: 'olive', smile: 0.3 } } },
  { file: 'photos/lake-erie-2023.jpg', on: ['I51', 'I62', 'I63'], caption: 'The same beach, sixty-one years later', date: 'August 2023', album: 'Summers', location: 'Sandusky', look: 'digital', scene: ['lake', { modern: true }],
    who: { I51: { x: 360, y: 660, h: 345, wear: 'summer', top: '#3f8f8a', hair: 'red', style: 'waves', smile: 0.26 }, I62: { x: 520, y: 668, h: 260, child: 1, wear: 'tee', top: '#f2b33d', bottom: '#3f5572', shorts: 1, hair: 'red', style: 'plaits', ribbon: '#3f8f8a', smile: 0.3 }, I63: { x: 640, y: 674, h: 205, child: 1, wear: 'tee', top: '#e2574c', stripes: '#fff', bottom: '#3f5572', shorts: 1, hair: 'black', style: 'curls', skin: 'olive', arms: 'wave', smile: 0.3 } } },
];
// a portrait each for the people one meets first: [id, year, where, look, background, how they are drawn]
const PORTRAITS = [
  ['I1', 'ca. 1885', 'bristol', 'albumen', '#93866e', { beard: 'full', top: '#33363c' }],
  ['I2', 'ca. 1885', 'bristol', 'albumen', '#93866e', { wear: 'gown', top: '#4f4356', hair: 'chestnut', brooch: 1, smile: 0.05 }],
  ['I3', 'ca. 1890', 'kecskemet', 'albumen', '#857b68', { moustache: 1, hair: 'grey', skin: 'olive', wear: 'work', top: '#37322e', sleeve: '#e9e2d2', hat: 'straw', hatColour: '#b9a26a' }],
  ['I4', 'ca. 1890', 'kecskemet', 'albumen', '#857b68', { wear: 'dress', long: 1, top: '#5a4a50', skin: 'olive', hair: 'black', hat: 'scarf', hatColour: '#c8bda6' }],
  ['I6', 'ca. 1895', 'uppsala', 'albumen', '#8d8a78', { wear: 'gown', top: '#46505c', hair: 'blond', brooch: 1 }],
  ['I7', '1905', 'cleveland', 'sepia', '#877d70', { moustache: 1, style: 'parted', top: '#33363f' }],
  ['I12', '1905', 'cleveland', 'sepia', '#877d70', { wear: 'gown', top: '#cfc3ae', skin: 'olive', hair: 'black', brooch: 1, smile: 0.14 }],
  ['I8', '1905', 'bristol', 'sepia', '#8b8270', { wear: 'gown', top: '#5c6673', hair: 'chestnut', hat: 'picture', hatColour: '#d9ceb4', smile: 0.12 }],
  ['I9', '1912', 'bristol', 'sepia', '#7f7a6c', { wear: 'uniform', top: '#34404e', hat: 'peaked', hatColour: '#2c3641', moustache: 1 }],
  ['I18', '1909', 'seattle', 'sepia', '#847b6a', { wear: 'gown', top: '#e2d9c6', hair: 'blond', smile: 0.18 }],
  ['I23', '1925', 'akron', 'bw', '#8f9290', { wear: 'dress', top: '#7b8794', hair: 'blond', style: 'bob', smile: 0.14 }],
  ['I29', '1950', 'columbus', 'bw', '#8c8f92', { top: '#5a5f6b', tie: '#5a3436', style: 'parted', glasses: 1, smile: 0.18 }],
  ['I38', '1950', 'toledo', 'bw', '#93908a', { wear: 'dress', top: '#a56a62', style: 'curls', smile: 0.2 }],
  ['I30', '1951', 'columbus', 'bw', '#8f9290', { wear: 'dress', top: '#8a9fb5', hair: 'blond', style: 'waves', smile: 0.22 }],
  ['I31', '1978', 'akron', 'faded', '#a08a68', { top: '#6b7f5c', shirt: '#f2d9a5', tie: '#7a4a2c', hair: 'blond', style: 'parted', smile: 0.2 }],
  ['I39', '1985', 'toledo', 'faded', '#7f93a5', { wear: 'casual', top: '#3f6a8a', style: 'curls', smile: 0.22 }],
  ['I50', '1985', 'toledo', 'faded', '#7f93a5', { wear: 'dress', top: '#5f8a72', hair: 'red', style: 'waves', smile: 0.24 }],
  ['I40', '1988', 'columbus', 'faded', '#9a8f78', { wear: 'casual', top: '#8a4b3a', hair: 'blond', beard: 'short', smile: 0.18 }],
  ['I51', '2020', 'columbus', 'digital', '#a9c2bd', { wear: 'casual', top: '#3f8f8a', hair: 'red', style: 'waves', smile: 0.26 }],
  ['I52', '2020', 'clifton', 'digital', '#c9bfa6', { wear: 'casual', top: '#d9a53d', hair: 'chestnut', style: 'long', smile: 0.26 }],
];
PHOTOS.unshift(...PORTRAITS.map(([id, date, where, look, colour, o]) => ({ file: `photos/portraits/${nameOf(id).toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ /g, '-')}-${date.replace(/\D/g, '')}.jpg`, on: [id], caption: nameOf(id), date, album: 'Portraits', location: at(where).split(',')[0],
  look, scene: ['studio', { colour }], zoom: { x: 480, y: 262, k: 1.95 }, upright: true, who: { [id]: { x: 480, y: 720, h: 590, ...o } } })));
// the cousins' own photo (the external tree)
const SHOP = { file: 'external/cousins/shop-1910.jpg', look: 'sepia', scene: ['shop', { sign: 'O. LINDQVIST', fill: '#3f5a4c' }],
  who: { I15: { x: 330, y: 690, h: 400, sex: 'M', hair: 'brown', moustache: 1, wear: 'work', top: '#3d3a36', sleeve: '#efe9dc', apron: '#e9e2d2', arms: 'hips' }, C3: { x: 640, y: 690, h: 365, sex: 'F', wear: 'gown', top: '#56607a', hair: 'blond', apron: '#efe9dc' }, C4: { x: 755, y: 694, h: 245, sex: 'M', child: 1, wear: 'sailor', top: '#e6e0d2', bottom: '#4d5870', shorts: 1, hair: 'blond' } } };
const FILM = { file: 'video/lake-erie-1962.mp4', on: ['I29', 'I25'], title: 'Home movie: Lake Erie, summer 1962' };

const faces = [];
async function takePhoto(ph) {
  const { jpeg, faces: boxes } = await photo({ look: ph.look, scene: ph.scene, zoom: ph.zoom, upright: ph.upright, front: ph.front?.() || '', people: Object.entries(ph.who).map(([key, o]) => ({ key, sex: P[key]?.[0], ...o })) });
  out(path.join('media', ph.file), jpeg);
  for (const [key, box] of Object.entries(boxes)) {
    if (key.startsWith('?')) faces.push({ photo: `media/${ph.file}`, box, label: ph.who[key].label });
    else if (P[key]) faces.push({ photo: `media/${ph.file}`, box, person: key });
  }
}
const [first, ...others] = process.argv.slice(2);
const only = first === '--only' ? others : null;     // while drawing: --only <part of a file name>, writes only those
for (const ph of [...PHOTOS, SHOP].filter((x) => !only || only.some((o) => x.file.includes(o)))) await takePhoto(ph);
if (only) process.exit(0);

// ---------- GEDCOM ----------
const L = ['0 HEAD', '1 SOUR GRAMPS', '2 VERS 5.2.3', '2 NAME Gramps', '1 DATE 19 DEC 2026', '1 SUBM @SUBM@', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8', '0 @SUBM@ SUBM', '1 NAME Demo Data'];
const event = (tag, date, place, value) => { L.push(`1 ${tag}${value ? ` ${value}` : ''}`); if (date) L.push(`2 DATE ${date}`); if (place) L.push(`2 PLAC ${place}`); };
const parseEvent = (s) => { const m = /^([A-Z]{4})(?: ([^@=]+?))?(?: @(\w+))?(?: = (.+))?$/.exec(s); if (!m) throw new Error(`not an event: ${s}`); return { tag: m[1], date: m[2] || null, place: at(m[3]), value: m[4] || null }; };
for (const [id, [sex, given, surname, born, bornAt, died, diedAt, events = [], more = {}]] of Object.entries(P)) {
  L.push(`0 @${id}@ INDI`, `1 NAME ${given} /${surname}/`, `2 GIVN ${given}`, `2 SURN ${surname}`);
  if (more.nick) L.push(`2 NICK ${more.nick}`);
  L.push(`1 SEX ${sex}`);
  event('BIRT', born, at(bornAt));
  const evs = events.map(parseEvent);
  for (const e of evs.filter((x) => x.tag !== 'BURI')) {
    if (e.tag === 'EVEN') { event('EVEN', e.date, e.place); L.push(`2 TYPE ${e.value}`); } else event(e.tag, e.date, e.place, e.value);
  }
  if (died) event('DEAT', died, at(diedAt));
  for (const e of evs.filter((x) => x.tag === 'BURI')) event(e.tag, e.date, e.place, e.value);
  if (more.note) L.push(`1 NOTE ${more.note}`);
  if (more.source) L.push(`1 SOUR ${more.source[0]}`, `2 PAGE ${more.source[1]}`);
  if (more.www) L.push(`1 WWW ${more.www}`);
  if (more.uid) L.push(`1 _UID ${more.uid}`);
  for (const m of [...PHOTOS.map((x) => ({ ...x, form: 'jpg', title: x.caption })), { ...FILM, form: 'mp4' }].filter((x) => x.on.includes(id))) L.push('1 OBJE', `2 FILE ${m.file}`, `3 FORM ${m.form}`, `2 TITL ${m.title}`);
  for (const [fid, f] of Object.entries(F)) if (f[4].includes(id)) { L.push(`1 FAMC @${fid}@`); if (f[5]?.kinds?.[id]) L.push(`2 PEDI ${f[5].kinds[id]}`); }
  for (const [fid, f] of Object.entries(F)) if (f[0] === id || f[1] === id) L.push(`1 FAMS @${fid}@`);
}
for (const [id, [husb, wife, date, place, children, more = {}]] of Object.entries(F)) {
  L.push(`0 @${id}@ FAM`);
  if (husb) L.push(`1 HUSB @${husb}@`);
  if (wife) L.push(`1 WIFE @${wife}@`);
  if (date) event('MARR', date, at(place));
  if (more.div) event('DIV', more.div);
  for (const c of children) L.push(`1 CHIL @${c}@`);
}
L.push('0 TRLR', '');
out('family.ged', L.join('\n'));
json('places.json', { note: 'Where the demo family\'s places are on the map, so the map works without looking them up (familykeeper places geocode). [lat, lon, kind]',
  places: Object.fromEntries(Object.values(PLACES).map(([name, lat, lon, kind = 'town']) => [name, [lat, lon, kind]])) });

// ---------- enrichment: life stories, and dates, captions, albums and tags for the GEDCOM's photos ----------
json('enrichment/photo-details.json', {
  format: 'familykeeper-enrichment', version: 1, system: 'family-album', label: 'the family album',
  people: Object.fromEntries(Object.entries(P).filter(([, p]) => p[8]?.about).map(([id, p]) => [id, { about: p[8].about }])),
  media: PHOTOS.map((ph) => ({ match: ph.file, caption: ph.caption, date: ph.date, album: ph.album, location: ph.location, tagged: Object.keys(ph.who).filter((k) => P[k]), uploadedBy: 'Maya (demo)' })),
});

// ---------- an external tree: the cousins' site, two matches, four new people, one album ----------
json('external/cousins-site.json', {
  format: 'familykeeper-external-tree', version: 1, system: 'cousins-site', label: 'the Lindqvist cousins\' site',
  url: 'https://example.org/lindqvist-cousins/', attribution: 'The Lindqvist cousins (demo)',
  people: [
    { id: 'C1', sameAs: 'I5', url: 'https://example.org/lindqvist-cousins/lars' },
    { id: 'C2', sameAs: 'I15', url: 'https://example.org/lindqvist-cousins/olof' },
    { id: 'C3', name: 'Ebba Holm', sex: 'F', birth: { date: '1874', place: 'Gävle, Sweden' }, death: { date: '1950', place: 'Gävle, Sweden' }, events: [{ type: 'occupation', value: 'shopkeeper', date: '1901' }] },
    { id: 'C4', name: 'Nils Lindqvist', sex: 'M', birth: { date: '1902', place: 'Gävle, Sweden' }, death: { date: '1971' }, notes: ['Ran the family shop after Olof, and closed it in 1965.'] },
    { id: 'C5', name: 'Greta Lindqvist', sex: 'F', birth: { date: '1905', place: 'Gävle, Sweden' }, death: { date: '1988' } },
  ],
  families: [{ id: 'CF1', husband: 'C2', wife: 'C3', children: ['C4', 'C5'], marriage: { date: '1900', place: 'Gävle, Sweden' } }],
  albums: [{ id: 'shop', title: 'The shop in Gävle' }],
  media: [{ id: 'CM1', file: 'media/external/cousins/shop-1910.jpg', caption: 'Olof, Ebba and Nils outside the shop', date: 'ca. 1910', album: 'shop', tagged: ['C2', 'C3', 'C4'] }],
});

// ---------- a correction and an addition from the research ----------
json('corrections.json', { corrections: [{
  id: 'demo-walter-birth', title: 'Walter\'s birth year', ops: [{ op: 'date', person: 'I27', event: 'birth', date: { raw: '26 APR 1904', year: 1904, month: 4, day: 26, iso: '1904-04-26' } }],
  note: 'The baptism record gives the following year (demo).' }] });
json('additions.json', { people: [{
  id: 'R-demo-1', name: { given: 'Rose', surname: 'Hartwell' }, sex: 'F', birth: { date: '4 AUG 1872', place: at('bristol') }, death: { date: '19 JAN 1874', place: at('bristol') },
  note: 'A daughter who died before she was two. No one living had heard of her; she is only in the parish registers (demo).', findings: ['demo-hartwell-2'],
}], families: [{ id: 'F1', children: ['R-demo-1'] }] });

// ---------- records: drawn, and what the research made of them ----------
const col = (xs, y0, y1) => xs.map((x) => `M${x} ${y0}V${y1}`).join('');
const rows = (ys, x0, x1) => ys.map((y) => `M${x0} ${y}H${x1}`).join('');
const census = [['Thomas Hartwell', 'Head', 'Mar', '39', 'Carpenter', 'Bristol'], ['Mary E.  do.', 'Wife', 'Mar', '35', 'Dressmaker', 'Bath'], ['William  do.', 'Son', '', '13', 'Scholar', 'Clifton'], ['Alice  do.', 'Daur', '', '11', 'Scholar', 'Clifton'], ['George  do.', 'Son', '', '5', 'Scholar', 'Clifton'], ['Mary  do.', 'Daur', '', '1', '', 'Clifton']];
const CX = [40, 300, 410, 500, 580, 740, 860];
out('research/images/census-1881.jpg', await paper({ rows: [
  { text: 'CENSUS OF ENGLAND AND WALES, 1881', x: 450, y: 58, size: 28, anchor: 'middle', bold: 1, spacing: 2 }, { text: 'Parish of Clifton', x: 60, y: 104, size: 21 }, { text: 'Albion Terrace, No. 4', x: 560, y: 106, size: 25, hand: 1 },
  ...['Name', 'Relation', 'Cond.', 'Age', 'Occupation', 'Where born'].map((s, i) => ({ text: s, x: CX[i] + 10, y: 152, size: 18, bold: 1 })),
  ...census.flatMap((r, k) => r.map((s, i) => ({ text: s, x: CX[i] + 10, y: 206 + k * 52, size: 26, hand: 1 }))),
  { text: 'Drawn for the familykeeper demo. Not a real record.', x: 450, y: 612, size: 17, anchor: 'middle' }], rules: col(CX, 126, 490) + rows([126, 166, 220, 272, 324, 376, 428, 490], 40, 860) }));
const ships = [['412', 'Novák, Josef', '31', 'm', 'smith', 'Pittsburgh'], ['413', 'Varga, Anna', '20', 'f', 'seamstress', 'Cleveland, O.'], ['414', 'Weiss, Lena', '24', 'f', 'servant', 'New York'], ['415', 'Weiss, Karl', '2', 'm', 'child', 'do.']];
const SX = [40, 120, 370, 440, 500, 660, 860];
out('research/images/passengers-1896.jpg', await paper({ rows: [
  { text: 'LIST OF PASSENGERS', x: 450, y: 62, size: 32, anchor: 'middle', bold: 1, spacing: 4 }, { text: 'Steamship', x: 60, y: 116, size: 21 }, { text: 'Augusta Marie', x: 160, y: 117, size: 27, hand: 1 }, { text: 'from Hamburg, arriving', x: 340, y: 116, size: 21 }, { text: '16 May 1896', x: 560, y: 117, size: 27, hand: 1 },
  ...['No.', 'Name', 'Age', 'Sex', 'Calling', 'Going to'].map((s, i) => ({ text: s, x: SX[i] + 10, y: 172, size: 18, bold: 1 })),
  ...ships.flatMap((r, k) => r.map((s, i) => ({ text: s, x: SX[i] + 10, y: 236 + k * 64, size: 27, hand: 1 }))),
  { text: 'One bag, one quilt. 11 dollars.', x: 130, y: 512, size: 25, hand: 1 }, { text: 'Drawn for the familykeeper demo. Not a real record.', x: 450, y: 612, size: 17, anchor: 'middle' }], rules: col(SX, 146, 460) + rows([146, 186, 254, 318, 382, 460], 40, 860) }));
out('research/images/baptism-1872.jpg', await paper({ rows: [
  { text: 'BAPTISMS solemnized in the Parish of Clifton in the year 1872', x: 450, y: 66, size: 25, anchor: 'middle', bold: 1 },
  ...['When baptized', 'Child', 'Parents', 'Abode', 'Trade'].map((s, i) => ({ text: s, x: [50, 220, 370, 600, 740][i], y: 142, size: 18, bold: 1 })),
  ...[['Aug. 25th', 'Rose', 'Thomas & Mary Ellen', 'Redcliffe', 'Carpenter'], ['', '', 'Hartwell', '', ''], ['Sept. 1st', 'Albert', 'John & Sarah Webb', 'Hotwells', 'Mariner']].flatMap((r, k) => r.map((s, i) => ({ text: s, x: [50, 220, 370, 600, 740][i], y: [204, 240, 322][k], size: 26, hand: 1 }))),
  { text: 'No. 112', x: 50, y: 244, size: 20 }, { text: 'No. 113', x: 50, y: 362, size: 20 }, { text: 'Drawn for the familykeeper demo. Not a real record.', x: 450, y: 612, size: 17, anchor: 'middle' }], rules: col([40, 210, 360, 590, 730, 860], 112, 400) + rows([112, 158, 270, 400], 40, 860) }));
out('research/images/sigrid-letter-1921.jpg', await paper({ width: 640, height: 860, rows: [
  { text: 'On board, 26 May 1921', x: 580, y: 84, size: 25, hand: 1, anchor: 'end' }, { text: 'Dear Gustav,', x: 70, y: 150, size: 31, hand: 1 },
  ...['We are four days out and I have been ill', 'for three of them. Today there is sun, and', 'a man from Örebro plays the accordion on', 'the third-class deck, always the same tune.', '', 'I have the shawl Grandmother wove around', 'me. She said it would hold as far as', 'America and then I must learn to weave', 'my own.', '', 'I do not think I shall come back. Do not', 'tell Father yet. Tell him about the sun.'].map((s, i) => ({ text: s, x: 70, y: 208 + i * 41, size: 29, hand: 1 })),
  { text: 'Your Siri', x: 560, y: 746, size: 34, hand: 1, anchor: 'end' }, { text: 'Drawn for the familykeeper demo. Not a real letter.', x: 320, y: 826, size: 15, anchor: 'middle' }] }));

const EX = 'https://example.org';
json('research/demo-hartwell.json', {
  group: 'demo-hartwell', researchedAt: '2026-12-19', summary: 'The first Hartwells in the records of Bristol and Clifton: the census of 1881, and a daughter nobody had heard of (all invented for the demo).',
  people: {
    I1: { narrative: 'Thomas appears in every census from 1851 to 1911. He is a scholar, then an apprentice, then a carpenter, and from 1891 a master carpenter who employs two men.\n\nThe baptism register gave the family back a daughter: Rose, born in 1872, who died before she was two.', findings: [
      { id: 'demo-hartwell-1', title: 'Census 1881: carpenter at 4 Albion Terrace', kind: 'fact', confidence: 'confirmed', date: { raw: '3 April 1881', iso: '1881-04-03' }, place: at('clifton'), quote: 'Thomas Hartwell, Head, Mar, 39, Carpenter, Bristol',
        description: 'The whole household is at home: Thomas, Mary Ellen and four children. George is five; Mary is one.', images: [{ file: 'images/census-1881.jpg', caption: 'The Hartwells in the census of 1881', date: '1881', showsLivingPeople: false, kind: 'record', rights: 'Drawn for the demo' }],
        sources: [{ title: 'Census of England and Wales, 1881 (demo)', citation: 'Clifton, piece 2461, folio 12', url: `${EX}/census/1881/clifton/2461/12` }],
        facts: [{ type: 'occupation', person: 'I1', name: 'Thomas Hartwell', title: 'carpenter', place: at('clifton'), date: '1881' }, { type: 'residence', person: 'I1', name: 'Thomas Hartwell', place: at('clifton'), address: '4 Albion Terrace', date: '1881' }] },
      { id: 'demo-hartwell-2', title: 'Baptism of Rose Hartwell', tell: 'Rose Hartwell was forgotten by everybody until her baptism was found in a church book.', kind: 'event', eventType: 'event', confidence: 'confirmed', date: { raw: '25 August 1872', iso: '1872-08-25' }, place: at('clifton'), quote: 'Aug. 25th, Rose, Thomas & Mary Ellen Hartwell, Redcliffe, Carpenter',
        description: 'A child no tree had. A burial of "Rose Hartwell, 17 months" follows in January 1874.', images: [{ file: 'images/baptism-1872.jpg', caption: 'Rose in the baptism register', date: '1872', showsLivingPeople: false, kind: 'record', rights: 'Drawn for the demo' }],
        sources: [{ title: 'Parish register of Clifton (demo)', citation: 'Baptisms 1872, no. 112' }, { title: 'Parish register of Clifton (demo)', citation: 'Burials 1874, no. 9' }] },
      { id: 'demo-hartwell-3', title: 'A brother, Edwin, apprenticed in Bath?', kind: 'relative', confidence: 'possible', date: { raw: '1858', iso: '1858' }, relative: { name: 'Edwin Hartwell', relation: 'brother', birth: 'about 1844', death: null },
        description: 'An Edwin Hartwell of Bristol, "son of the late Jas. Hartwell, joiner", is bound to a cabinet maker in Bath. The father\'s name and trade fit. Nothing else ties him to Thomas yet.', sources: [{ title: 'Register of apprentices, Bath (demo)', citation: 'vol. 14, p. 207' }] },
    ] },
    I8: { narrative: 'Alice is named in a newspaper\'s list of teachers who marched in June 1911.', findings: [
      { id: 'demo-hartwell-4', title: '"Miss A. Hartwell, of Clifton" among the marchers', tell: 'Alice Hartwell marched for the women\'s vote in London in June 1911, with the teachers of the West of England.', kind: 'fact', confidence: 'probable', date: { raw: '19 June 1911', iso: '1911-06-19' }, place: at('london'), quote: 'the teachers of the West Country, among them Miss A. Hartwell, of Clifton, with a banner of her own work',
        sources: [{ title: 'The Western Observer, 19 June 1911 (demo)', citation: 'p. 5, col. 2', url: `${EX}/newspapers/western-observer/1911-06-19/5` }] },
    ] },
  },
  places: [{ name: 'Albion Terrace, Clifton', note: 'A row of eleven houses built between 1868 and 1884. Thomas made the staircases in eight of them, and lived in number 4 from 1874.', appliesTo: ['I1', 'I2', 'I7', 'I8', 'I9', 'I10', 'I52'], lat: 51.4655, lon: -2.6172, sources: [{ title: 'Clifton rate books, 1870–1890 (demo)' }] }],
  openQuestions: ['Where is the second volume of Thomas\'s diary (1889–1897)?', 'Is Edwin Hartwell, apprenticed in Bath in 1858, a brother of Thomas?'],
  searchedWithoutResult: [{ source: 'Wills proved at Bristol (demo)', query: 'Hartwell 1914–1920', note: 'No will of Thomas or Mary Ellen.' }],
});
out('research/demo-hartwell.md', '# demo-hartwell\n\nThe first Hartwells in the records of Bristol and Clifton, invented for the demo.\n');
json('research/crossings.json', {
  group: 'crossings', researchedAt: '2026-12-20', summary: 'How the family came to America: William in 1895, Anna in 1896, Astrid in 1904 and Sigrid in 1921 (all invented for the demo).',
  people: {
    I12: { narrative: 'Anna is on the passenger list of the Augusta Marie, which left Hamburg on 2 May 1896. She was going to "Cleveland, O." and had eleven dollars.', findings: [
      { id: 'demo-crossings-1', title: 'Arrival in New York on the Augusta Marie', tell: 'Anna Varga landed in New York in May 1896 with eleven dollars.', kind: 'event', eventType: 'immigration', confidence: 'confirmed', date: { raw: '16 May 1896', iso: '1896-05-16' }, place: at('newyork'), quote: '413, Varga, Anna, 20, f, seamstress, Cleveland, O.',
        images: [{ file: 'images/passengers-1896.jpg', caption: 'Anna on the passenger list', date: '1896', showsLivingPeople: false, kind: 'record', rights: 'Drawn for the demo' }], sources: [{ title: 'Passenger lists, New York, 1896 (demo)', citation: 'Augusta Marie, list 9, no. 413', url: `${EX}/ships/augusta-marie/1896-05-16` }] },
      { id: 'demo-crossings-2', title: 'Wages book: "A. Varga, counter"', kind: 'fact', confidence: 'probable', date: { raw: 'June 1896', iso: '1896-06' }, place: at('cleveland'), description: 'The bakery on Detroit Avenue where William rented the room upstairs.',
        sources: [{ title: 'Wages book of Miller\'s Bakery, Cleveland (demo)', citation: '1896, f. 31' }], facts: [{ type: 'occupation', person: 'I12', name: 'A. Varga', title: 'shop assistant', place: 'Cleveland', date: '1896' }] },
    ] },
    I7: { narrative: 'William sailed from Liverpool in March 1895.', findings: [
      { id: 'demo-crossings-3', title: 'Departure from Liverpool', kind: 'event', eventType: 'emigration', confidence: 'confirmed', date: { raw: '14 March 1895', iso: '1895-03-14' }, place: at('liverpool'), quote: 'Wm. Hartwell, 27, joiner, 1 chest of tools', sources: [{ title: 'Outward passenger lists, Liverpool, 1895 (demo)', citation: 'March, sheet 40' }] },
      { id: 'demo-crossings-4', title: 'Citizen on the same day as Anna', tell: 'William Hartwell and Anna Varga became American citizens on the same day.', kind: 'event', eventType: 'naturalization', confidence: 'confirmed', date: { raw: '6 October 1902', iso: '1902-10-06' }, place: at('cleveland'), sources: [{ title: 'Naturalization records, Cuyahoga County (demo)', citation: 'vol. 22, p. 118' }] },
    ] },
    I23: { narrative: 'The letter Sigrid wrote on her fourth day at sea came back to her from her brother Gustav in 1960. The family still has it.', findings: [
      { id: 'demo-crossings-5', title: 'A letter from the boat', kind: 'fact', confidence: 'confirmed', date: { raw: '26 May 1921', iso: '1921-05-26' }, quote: 'She said it would hold as far as America and then I must learn to weave my own.', images: [{ file: 'images/sigrid-letter-1921.jpg', caption: 'Sigrid\'s letter to Gustav', date: '1921', showsLivingPeople: false, kind: 'letter', rights: 'Drawn for the demo' }],
        sources: [{ title: 'Letter in the family\'s keeping (demo)', citation: 'Sigrid Lindqvist to Gustav Lindqvist, 26 May 1921' }] },
      { id: 'demo-crossings-6', title: 'The hospital says she was born in 1895', kind: 'fact', confidence: 'possible', date: { raw: '1922', iso: '1922' }, conflictsWith: 'born 13 March 1894 in the tree. The hospital\'s staff list gives 1895. The church book has 1894, so the tree is left as it is.', sources: [{ title: 'Staff register, Akron City Hospital (demo)', citation: '1922, no. 61' }] },
    ] },
    I18: { narrative: null, findings: [
      { id: 'demo-crossings-7', title: 'By train to Seattle', kind: 'event', eventType: 'residence', confidence: 'probable', date: { raw: 'October 1904', iso: '1904-10' }, place: at('seattle'), description: 'A Miss A. Lindquist takes a room in October 1904. By 1909 she owns the house.', sources: [{ title: 'City directory of Seattle, 1905 (demo)', citation: 'p. 633' }] },
    ] },
  },
  context: [{ title: 'Crossing the Atlantic in the 1890s', text: 'A steamer took eight to twelve days. Most emigrants travelled in steerage, in rooms for dozens of people below the water line, and brought their own bedding.\n\nNew York examined arriving passengers at Ellis Island from 1892. They were asked where they were going, who had paid for the ticket, and how much money they had.', appliesTo: ['I7', 'I12', 'I18'], sources: [{ title: 'Written for the demo' }] }],
  openQuestions: ['Did William and Anna travel to Ohio by the same railway?'],
});
out('research/crossings.md', '# crossings\n\nHow the family came to America, invented for the demo.\n');
json('research/the-mill.json', {
  group: 'the-mill', researchedAt: '2026-12-12', summary: 'The mill at Kecskemét, and the brother who did not come home (all invented for the demo).',
  people: {
    I3: { narrative: 'Ferenc rented the mill in 1875 and owned it by 1889.', findings: [
      { id: 'demo-varga-1', title: 'Buys the mill', kind: 'fact', confidence: 'confirmed', date: { raw: '4 May 1889', iso: '1889-05-04' }, place: at('kecskemet'), sources: [{ title: 'Land register of Kecskemét (demo)', citation: 'sheet 2207' }], facts: [{ type: 'occupation', person: 'I3', name: 'Ferenc Varga', title: 'mill owner', place: 'Kecskemét', date: '1889' }] },
      { id: 'demo-varga-2', title: 'Married at Szeged: the bride\'s father is a potter', kind: 'relative', confidence: 'probable', date: { raw: '15 July 1872', iso: '1872-07-15' }, place: at('szeged'), relative: { name: 'Mihály Kovács', relation: 'father-in-law', birth: 'about 1820', death: null }, sources: [{ title: 'Marriage register, Szeged (demo)', citation: '1872, no. 88' }] },
    ] },
    I13: { narrative: 'János is on a list of the missing from the summer of 1916.', findings: [
      { id: 'demo-varga-3', title: 'Missing since July 1916', kind: 'fact', confidence: 'probable', date: { raw: 'July 1916', iso: '1916-07' }, sources: [{ title: 'Lists of losses, 1916 (demo)', citation: 'no. 512, p. 40' }] },
    ] },
  },
  openQuestions: ['Who are the three girls in the photo Erzsébet kept?'],
  searchedWithoutResult: [{ source: 'Baptisms, Szeged (demo)', query: 'Varga 1846–1850', note: 'The registers before 1851 were lost in a flood.' }],
});
out('research/the-mill.md', '# the-mill\n\nThe mill at Kecskemét, invented for the demo.\n');

// ---------- what the relatives do on the site ----------
const press = (f) => `media/photos/${f}.jpg`;
const captionOf = (key) => PHOTOS.find((x) => `media/${x.file}` === key).caption;
const memory = (by, daysAgo, about, body) => (P[about] ? { by, daysAgo, person: about, label: nameOf(about), body } : { by, daysAgo, photo: press(about), label: captionOf(press(about)), body });
const memories = [
  memory('Maya', 1, 'I1', 'The first page of the diary, 1 January 1880: "Frost. Finished the stair at No. 7. George has said a word and it was hammer."'),
  memory('Robert', 2, 'maple-street-1938', 'I am the one squinting. Mother had told me there was a bird in the camera, and I was going to see it come out.'),
  memory('Claire', 4, 'I2', 'I had one of her dresses copied from the 1880 photo for Iris\'s school day. The sleeves are harder than they look.'),
  memory('Jim', 5, 'I25', 'Grandpa measured everything twice except that boat. We took the door off with a crowbar on a Sunday morning so the neighbours would be at church.'),
  memory('Emma', 6, 'frank-lakeside-six-1934', 'The trumpet has a dent just under the first valve. It is in this picture already!'),
  memory('Jim', 8, 'I29', 'Dad unrolled the wallpaper on the kitchen floor every Thanksgiving, and somebody always had to be moved because a cousin had been born.'),
  memory('Robert', 9, 'I23', 'She counted in Swedish when she took your pulse, and in English when she gave you your allowance.'),
  memory('Sophie', 11, 'I12', 'I have baked the poppy-seed roll 40 times now. "Flour, enough" is about 480 grams.'),
  memory('Maya', 13, 'picnic-1962', 'We went back to the same beach in 2023. The water is cleaner and the hot dogs are worse.'),
  memory('Robert', 16, 'I36', 'Danny taught me to ride a bicycle by letting go and not telling me. I was seventeen when the telegram came. I still ride.'),
  memory('Claire', 19, 'thomas-workshop-1895', 'The window is still there. It is a coffee shop now, and I have not told them why I always want that table.'),
  memory('Jim', 23, 'I28', 'Uncle Frank played at our wedding, seventy-four years old, and the band could not keep up.'),
  memory('Emma', 40, 'I54', 'If anyone finds a recording of the Lakeside Six, I will trade a kidney.'),
  memory('Robert', 55, 'christmas-1969', 'The poppy-seed roll was on a plate just outside the picture. The plate is empty. That was me.'),
];
const found = { 'photos/three-girls-1908.jpg': null, 'photos/maya-lucas-2012.jpg': ['Claire', 7], 'photos/michael-grace-1973.jpg': ['Robert', 12], 'photos/novak-bakery-1955.jpg': ['Robert', 18] };
for (const [file, by] of Object.entries(found)) if (by) { const f = faces.filter((x) => x.photo === `media/${file}` && x.person).at(-1); [f.by, f.daysAgo] = by; }
// what they did in the great events of their time (core/roles.mjs); two wait for a yes or a no
const roles = [
  {"person": "I10", "event": "ww1", "role": "helper", "what": "Nurse at a field hospital at Étaples for four winters", "date": "from 1915 to 1919", "place": "Étaples, France", "basis": "record", "sources": [{"title": "Service card, Volunteer nurses"}], "state": "confirmed"},
  {"person": "I13", "event": "ww1", "role": "killed", "what": "Infantryman; fell, and nobody knows where", "date": "1916", "basis": "told", "sources": [{"title": "The family Bible"}], "state": "confirmed"},
  {"person": "I25", "event": "ww1", "role": "soldier", "what": "US Army, in France in the last year of the war", "date": "1918", "place": "France", "basis": "record", "sources": [{"title": "Discharge paper"}], "state": "confirmed"},
  {"person": "I21", "event": "ww2", "role": "killed", "what": "Fire warden, killed on duty on the first night of the raids", "date": "24 November 1940", "place": "Bristol, England", "basis": "record", "sources": [{"title": "Civil defence roll of honour"}], "state": "confirmed"},
  {"person": "I28", "event": "ww2", "role": "soldier", "what": "Played the trumpet in an army band", "date": "from 1943 to 1945", "basis": "told", "sources": [{"title": "Emma"}], "state": "confirmed"},
  {"person": "I29", "event": "ww2", "role": "soldier", "what": "Built bridges with the US Army engineers", "date": "from 1944 to 1946", "place": "Normandy, France", "basis": "told", "sources": [{"title": "His own lessons, as Jim remembers them"}], "state": "confirmed"},
  {"person": "I7", "event": "emigration-americas", "role": "emigrant", "what": "Left Bristol at twenty-seven for Cleveland", "date": "1895", "place": "New York, USA", "basis": "record", "sources": [{"title": "Passenger list"}], "state": "confirmed"},
  {"person": "I12", "event": "emigration-americas", "role": "emigrant", "what": "Crossed from Hamburg alone, the day after her twentieth birthday", "date": "1896", "place": "New York, USA", "basis": "record", "sources": [{"title": "Passenger list"}], "state": "confirmed"},
  {"person": "I18", "event": "emigration-americas", "role": "emigrant", "what": "Took the train until there was sea again", "date": "1904", "place": "Seattle, USA", "basis": "told", "sources": [{"title": "Family story"}], "state": "confirmed"},
  {"person": "I24", "event": "ww2", "role": "helper", "what": "Wrote about the refugees who came over the sea", "date": "1943", "place": "Stockholm, Sweden", "basis": "told", "sources": [{"title": "note", "quote": "He hid two of them in the print room."}], "state": "suggested", "why": "The note says that they stayed with him."},
  {"person": "I26", "event": "ww2", "role": "convicted", "what": "Fined for selling ration stamps", "date": "1944", "place": "Toledo, USA", "basis": "told", "sources": [{"title": "note", "quote": "It cost him forty dollars."}], "hidden": true, "state": "suggested"},
];

json('life.json', { note: 'What the demo\'s made-up relatives wrote on the site, and who is where in the photos (box: x, y, width, height, as parts of the photo). core/demo.mjs puts it in the database.',
  relatives: { Maya: 'I51', Jim: 'I39', Robert: 'I31', Claire: 'I52', Emma: 'I54', Sophie: 'I55' }, memories, faces, roles });

const info = { root: ROOT, title: 'The Hartwell family (demo)', people: Object.keys(P).length, families: Object.keys(F).length };
json('demo.json', info);

// ---------- the film (needs ffmpeg; kept as is when there is none) ----------
// FFMPEG set to nothing findable leaves the film alone
const FPS = 12, SECONDS = 12;
const filmFile = path.join(HERE, 'media', FILM.file);
const ffmpeg = process.env.FFMPEG || 'ffmpeg';
let have = true;
try { execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' }); } catch { have = false; console.warn('no ffmpeg: the film was not made again'); }
if (have) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-film-'));
  const N = FPS * SECONDS;
  const sin = (t, k, a) => Math.sin(t * k) * a;
  for (let i = 0; i < N; i++) {
    const t = i / FPS, run = Math.max(0, t - 5.5);
    const jim = { x: 960 - Math.min(t, 5) * 72 - run * 30, y: 655 - Math.abs(sin(t, 7, 12)), h: 215 };
    const dan = { x: 1080 - Math.min(t, 5.6) * 72, y: 664 - Math.abs(sin(t + 0.3, 8, 11)), h: 175 };
    const people = [
      { sex: 'M', x: 240, y: 645, h: 355, wear: 'tee', top: '#e8e2d0', stripes: '#2f6b9a', bottom: '#8a7a58', shorts: 1, style: 'parted', arms: t > 7 && Math.floor(t * 3) % 2 ? 'wave' : 'hips', glasses: 1, smile: 0.22 },
      { sex: 'F', x: 390 + sin(t, 1.2, 4), y: 650, h: 330, wear: 'summer', top: '#e25d4f', style: 'curls', smile: 0.22, arms: Math.floor(t * 2.5) % 2 && t < 4 ? 'wave' : 'down' },
      { sex: 'M', ...jim, child: 1, wear: 'tee', top: '#4f86c6', bottom: '#d9503f', shorts: 1, smile: 0.26, arms: Math.floor(t * 4) % 2 ? 'wave' : 'down' },
      { sex: 'M', ...dan, child: 1, wear: 'tee', top: '#5aa06a', bottom: '#e9e2cd', shorts: 1, hair: 'blond', smile: 0.26, arms: Math.floor(t * 4 + 1) % 2 ? 'wave' : 'down' },
    ].map((o) => figure(o).svg).join('');
    const flicker = 0.05 + Math.abs(sin(i, 2.3, 0.05));
    const svg = sceneSvg(`<g transform="translate(${(sin(i, 1.7, 1.6)).toFixed(1)} ${(sin(i, 2.9, 1.8)).toFixed(1)})">${SCENES.lake({ t })}${people}${SCENES.blanket()}</g><rect width="960" height="720" fill="#ffb347" fill-opacity="${flicker.toFixed(3)}"/><path d="M0 0H960V720H0Z M60 24Q24 24 24 60V660Q24 696 60 696H900Q936 696 936 660V60Q936 24 900 24Z" fill="#0c0806" fill-rule="evenodd"/>`);
    fs.writeFileSync(path.join(dir, `${String(i).padStart(4, '0')}.jpg`), await finish(svg, 'slide', { width: 480, quality: 88 }));
  }
  fs.mkdirSync(path.dirname(filmFile), { recursive: true });
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%04d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '31', '-preset', 'slow', '-movflags', '+faststart', filmFile]);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`demo family: ${info.people} people, ${info.families} families, ${PHOTOS.length + 1} photos; root ${ROOT} (${nameOf(ROOT)})`);
