'use strict';
// Gemini Classic, the round mascot, 16×16, from https://github.com/luniiya/chibi-agents
// (agents/gemini-classic/sprite.json, commit a6b6fe8). MIT License, Copyright (c)
// 2026 Luniiya; full notice in internal/sprites/data/NOTICE.md. Back views are left out.
const GEMINI_PAL = {"A": "#242039", "R": "#ff4145", "r": "#d82541", "H": "#ff9990", "G": "#27c477", "g": "#09965c", "Y": "#ffcf28", "y": "#f59c16", "W": "#ffffff", "B": "#52aff5", "b": "#237fe6"};
const GEMINI_FRAMES = {
  idle: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRWWWWRrA...', '..AGRWBBBBWYYA..', '..AGGWBWBBWYYA..',
    '..AGGWBBBBWYYA..', '.AAGGGWbbWYYYAA.', 'A.AGGGGWWYYYyA.A', 'A..AGGGGGYYyA..A',
    '....AAgggyAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  idle3: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRWWWWRrA...', '..AGRWWWWWWYYA..', '..AGGWWWWWWYYA..',
    '..AGGWbbbbWYYA..', '.AAGGGWWWWYYYAA.', 'A.AGGGGWWYYYyA.A', 'A..AGGGGGYYyA..A',
    '....AAgggyAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  work: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRWWWWRrA...', '..AGRWBBBBWYYA..', '..AGGWBWBBWYYA..',
    '..AGGWBBBBWYYA.A', '..AGGGWbbWYYYAAA', '.AAGGGGWWYYYyA..', '.AAAGGGGGYYyA...',
    '....AAgggyAA....', '......AAAA......', '.....A....A.....', '....AA....AA....',
  ],
  work2: [
    '...A........A...', '....A.AAAA.A....', '....AARRRRAA....', '...ARHHRRRRrA...',
    '...ARRRWWRRrA...', '..AGRRWWWWYYYA..', '..AGGWWBBWWYYA..', 'A.AGGWBWWBWYYA..',
    'AAAGGGWWWWYYYA..', '..AGGGGWWYYYyAA.', '..AAGGGGGYYyA.A.', '....AAgggyAA....',
    '......AAAA......', '.....A....A.....', '.....A....A.....', '................',
  ],
  work3: [
    '...A........A...', '....A.AAAA.A....', '....AARRRRAA....', '...ARHHRRRRrA...',
    '...ARRRWWRRrA...', '..AGRRWWWWYYYA..', 'A.AGGWWBBWWYYA.A', 'AAAGGWBWWBWYYAAA',
    '..AGGGWWWWYYYA..', '..AGGGGWWYYYyA..', '...AGGGGGYYyA...', '....AAgggyAA....',
    '......AAAA......', '.....A....A.....', '....AA....AA....', '................',
  ],
  sleep: [
    '................', '................', '...A........A...', '....A.AAAA.A....',
    '....AARRRRAA....', '...ARHHRRRRrA...', '...ARRRWWRRrA...', '..AGRRWWWWYYYA..',
    '..AGGWWWWWWYYA..', '..AGGWBBBBWYYA..', '..AGGGWWWWYYYA..', '..AGGGGWWYYYyA..',
    '...AAGGGGYYAA...', '....AAgggyAA....', '......AAAA......', '....AA....AA....',
  ],
  idle_left: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ArRRRRHHRA...', '...AWWRRRRRRA...', '..AWWWWRRRRGGA..', '..AWBWWWRRGGGA..',
    '..AWBBWWGGGGGA..', '..AWWWWGGGAGGA..', '..AyWWYGGGAGGA..', '...AyYYGGGAGA...',
    '....AAygggAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  idle_left3: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ArRRRRHHRA...', '...AWWRRRRRRA...', '..AWWWWRRRRGGA..', '..AWWWWWRRGGGA..',
    '..AWbbWWGGGGGA..', '..AWWWWGGGAGGA..', '..AyWWYGGGAGGA..', '...AyYYGGGAGA...',
    '....AAygggAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  idle_right: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRRRRRWWA...', '..AGGRRRRWWWWA..', '..AGGGRRWWWBWA..',
    '..AGGGGGWWBBWA..', '..AGGAGGGWWWWA..', '..AGGAGGGYWWyA..', '...AGAGGGYYyA...',
    '....AAgggyAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  idle_right3: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRRRRRWWA...', '..AGGRRRRWWWWA..', '..AGGGRRWWWWWA..',
    '..AGGGGGWWbbWA..', '..AGGAGGGWWWWA..', '..AGGAGGGYWWyA..', '...AGAGGGYYyA...',
    '....AAgggyAA....', '......AAAA......', '......A..A......', '.....A....A.....',
  ],
  walk_down: [
    '...A........A...', '....A.AAAA.A....', '....AARRRRAA....', '...ARHHRRRRrA...',
    '...ARRWWWWRrA...', '..AGRWBBBBWYYA..', '..AGGWBWBBWYYA..', 'A.AGGWBBBBWYYA..',
    'AAAGGGWbbWYYYA..', '..AGGGGWWYYYyAA.', '...AGGGGGYYyA..A', '....AAgggyAA....',
    '......AAAA......', '.....A....A.....', '....AA.....A....', '...........AA...',
  ],
  walk_down2: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRWWWWRrA...', '..AGRWBBBBWYYA..', '..AGGWBWBBWYYA..',
    '..AGGWBBBBWYYA.A', '..AGGGWbbWYYYAAA', '.AAGGGGWWYYYyA..', 'A..AGGGGGYYyA...',
    '....AAgggyAA....', '......AAAA......', '.....A....AA....', '....AA..........',
  ],
  walk_left: [
    '...A........A...', '....A.AAAA.A....', '....AARRRRAA....', '...ArRRRRHHRA...',
    '...AWWRRRRRRA...', '..AWWWWRRRRGGA..', '..AWBWWWRRGGGA..', 'A.AWBBWWGGGGGA..',
    'AAAWWWWGGGGAGA..', '..AyWWYGGGGGAA..', '...AyYYGGGGGAA..', '....AAygggAA....',
    '......AAAA......', '.....A....A.....', '....AA.....A....', '...........AA...',
  ],
  walk_left2: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ArRRRRHHRA...', '...AWWRRRRRRA...', '..AWWWWRRRRGGA..', '..AWBWWWRRGGGA..',
    '..AWBBWWGGGGGA..', '..AWWWWGGGAGGA..', '..AyWWYGGAGGGA..', '...AyYYAAGGGA...',
    '....AAygggAA....', '......AAAA......', '.....A....AA....', '....AA..........',
  ],
  walk_right: [
    '...A........A...', '....A.AAAA.A....', '....AARRRRAA....', '...ARHHRRRRrA...',
    '...ARRRRRRWWA...', '..AGGRRRRWWWWA..', '..AGGGRRWWWBWA..', '..AGGGGGWWBBWA.A',
    '..AGAGGGGWWWWAAA', '..AAGGGGGYWWyA..', '..AAGGGGGYYyA...', '....AAgggyAA....',
    '......AAAA......', '.....A....A.....', '....AA.....A....', '...........AA...',
  ],
  walk_right2: [
    '................', '...A........A...', '....A.AAAA.A....', '....AARRRRAA....',
    '...ARHHRRRRrA...', '...ARRRRRRWWA...', '..AGGRRRRWWWWA..', '..AGGGRRWWWBWA..',
    '..AGGGGGWWBBWA..', '..AGGAGGGWWWWA..', '..AGGGAGGYWWyA..', '...AGGGAAYYyA...',
    '....AAgggyAA....', '......AAAA......', '.....A....AA....', '....AA..........',
  ],
};
// It has fewer frames than the pastel chibis: the same ones serve several poses.
for (const [pose, same] of Object.entries({"idle2": "idle", "work4": "work2", "idle_left2": "idle_left", "idle_right2": "idle_right", "walk_down3": "walk_down", "walk_down4": "walk_down2", "walk_left3": "walk_left", "walk_left4": "walk_left2", "walk_right3": "walk_right", "walk_right4": "walk_right2"})) GEMINI_FRAMES[pose] = GEMINI_FRAMES[same];
