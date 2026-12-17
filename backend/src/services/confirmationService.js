// Speech-to-text often hears ARIA's name as "Arya" or "Aarya"; it carries no meaning in a reply.
const NAME = /\b(?:aria|arya|aarya|ariya)\b/gi;
export function stripAriaName(message){
  return String(message).replace(/[’‘]/g,"'").replace(NAME,'').replace(/^[\s,.!?;:]+|[\s,;:]+$/g,'').replace(/\s+/g,' ').trim();
}
/** True when the customer only said ARIA's name or a greeting ("Arya", "hello Aria"): not an answer to anything. */
export function isNameOnly(message){
  return /^(?:(?:hello|hi|hey|ok so|so|um+|uh+|hmm+)[,!.?\s]*)*$/i.test(stripAriaName(message).replace(/[.!?]+$/,''));
}
export function isAffirmative(message){
  const text=stripAriaName(message);
  const yes="(?:yes|yeah|yep|yup|yes please|sure|okay|ok|alright|all right|fine|perfect|great|absolutely|of course|correct|right|confirmed|confirm(?: it| that| please)?|please confirm|that(?:'s| is) (?:right|correct|fine|good|perfect)|that works|works for me|sounds good|please do|do it|go ahead|note it|note that|book it|that time is fine)";
  return new RegExp('^(?:please[,\\s]+)?'+yes+'(?:[,!.;\\s]+(?:'+yes+'|please|thanks|thank you|call me then|bye))*[.!;\\s]*$','i').test(text);
}
