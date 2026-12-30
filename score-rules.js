// One combo rule set for single-player, Tandem and Versus.
(function(root){
  'use strict';
  const baseMultiplier=combo=>combo>=15?8:combo>=10?4:combo>=5?2:1;
  root.GuitarScore=Object.freeze({baseMultiplier,BOOST_TARGET:20,BOOST_SECONDS:12});
})(typeof window!=='undefined'?window:globalThis);
