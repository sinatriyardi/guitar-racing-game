// One combo rule set for single-player, Tandem and Versus.
(function(root){
  'use strict';
  const baseMultiplier=combo=>combo>=15?8:combo>=10?4:combo>=5?2:1;
  // Overdrive doubles the CURRENT combo tier, not a snapshot from activation.
  const effectiveMultiplier=(combo,overdrive=false)=>baseMultiplier(combo)*(overdrive?2:1);
  const multiplierBreakdown=combo=>baseMultiplier(combo)+'× × 2 = '+effectiveMultiplier(combo,true)+'×';
  root.GuitarScore=Object.freeze({baseMultiplier,effectiveMultiplier,multiplierBreakdown,BOOST_TARGET:20,BOOST_SECONDS:12});
})(typeof window!=='undefined'?window:globalThis);
