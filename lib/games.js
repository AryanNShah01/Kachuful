// Picks the right rules module for a room. Rooms saved before poker existed have no `game` field.
import { viewFor as kachufulView } from './room.js';
import { pokerView } from './pokerRoom.js';

export const GAMES = ['kachuful', 'poker'];
export const gameOf = (room) => room.game || 'kachuful';
export const viewForRoom = (room, pid, now) => (gameOf(room) === 'poker' ? pokerView(room, pid, now) : kachufulView(room, pid, now));
