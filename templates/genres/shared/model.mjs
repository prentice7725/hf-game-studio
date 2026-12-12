import createGame from './engine.js';
import rules from './rules.js';

export function simulate({strategy},seed){
 return createGame(rules,seed).auto(strategy);
}
