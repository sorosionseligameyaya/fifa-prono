'use strict';
const CATEGORIES = ['FIFA 23', 'FC 24', 'FC 25', 'FC 26', 'VOLTA', 'Autres FIFA / EA FC'];
function normaliserNom(nom) { return String(nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function validerResultat(entree = {}) {
 const eventId=String(entree.event_id||'').trim(), domicile=String(entree.domicile||'').trim(), exterieur=String(entree.exterieur||'').trim(), championnat=String(entree.championnat||'').trim(), categorie=String(entree.categorie||'').trim();
 const scoreDomicile=Number(entree.score_domicile), scoreExterieur=Number(entree.score_exterieur), date=entree.date?new Date(entree.date):new Date();
 if(entree.score_domicile == null || entree.score_exterieur == null || String(entree.score_domicile).trim()==='' || String(entree.score_exterieur).trim()==='')return{valide:false,erreur:'Scores requis.'};
 if(!eventId||eventId.length>150)return{valide:false,erreur:'Identifiant de match requis (150 caractères maximum).'};
 if(!domicile||!exterieur||domicile.length>100||exterieur.length>100)return{valide:false,erreur:'Les deux équipes sont obligatoires (100 caractères maximum).'};
 if(normaliserNom(domicile)===normaliserNom(exterieur))return{valide:false,erreur:'Les deux équipes doivent être différentes.'};
 if(!championnat||championnat.length>180)return{valide:false,erreur:'Compétition obligatoire (180 caractères maximum).'};
 if(!CATEGORIES.includes(categorie))return{valide:false,erreur:'Catégorie FIFA non reconnue.'};
 if(!Number.isSafeInteger(scoreDomicile)||scoreDomicile<0||scoreDomicile>99||!Number.isSafeInteger(scoreExterieur)||scoreExterieur<0||scoreExterieur>99)return{valide:false,erreur:'Les scores doivent être des nombres entiers compris entre 0 et 99.'};
 if(Number.isNaN(date.getTime()))return{valide:false,erreur:'Date du match invalide.'};
 return{valide:true,resultat:{event_id:eventId,domicile,exterieur,championnat,categorie,format:String(entree.format||'').trim().slice(0,40)||null,score_domicile:scoreDomicile,score_exterieur:scoreExterieur,date:date.toISOString()}};
}
function calculerStatistiques(resultats=[]) {
 const equipes=new Map(); function obtenir(nom){const cle=normaliserNom(nom);if(!equipes.has(cle))equipes.set(cle,{equipe:nom,matchs:0,victoires:0,nuls:0,defaites:0,buts_marques:0,buts_encaisses:0,plus_de_1_5:0,plus_de_2_5:0,btts_oui:0});return equipes.get(cle);}
 for(const match of resultats){if(!match||match.statut!=='TERMINE')continue;const x=Number(match.score_domicile),y=Number(match.score_exterieur);if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))continue;const a=obtenir(match.domicile),b=obtenir(match.exterieur);a.matchs++;b.matchs++;a.buts_marques+=x;a.buts_encaisses+=y;b.buts_marques+=y;b.buts_encaisses+=x;if(x>y){a.victoires++;b.defaites++;}else if(x<y){b.victoires++;a.defaites++;}else{a.nuls++;b.nuls++;}const total=x+y;if(total>=2){a.plus_de_1_5++;b.plus_de_1_5++;}if(total>=3){a.plus_de_2_5++;b.plus_de_2_5++;}if(x>0&&y>0){a.btts_oui++;b.btts_oui++;}}
 return[...equipes.values()].map(e=>({...e,moyenne_buts_marques:Number((e.buts_marques/e.matchs).toFixed(2)),moyenne_buts_encaisses:Number((e.buts_encaisses/e.matchs).toFixed(2)),taux_victoires:Number((100*e.victoires/e.matchs).toFixed(1)),taux_plus_de_1_5:Number((100*e.plus_de_1_5/e.matchs).toFixed(1)),taux_plus_de_2_5:Number((100*e.plus_de_2_5/e.matchs).toFixed(1)),taux_btts:Number((100*e.btts_oui/e.matchs).toFixed(1))}));
}
function construireAnalyse(a,b,contexte={}) {
 if(!a||!b||!Number.isSafeInteger(a.matchs)||!Number.isSafeInteger(b.matchs)||a.matchs<10||b.matchs<10)return null;const moyenne=(x,y)=>Number(((x+y)/2).toFixed(1));const buts1=Number(((a.moyenne_buts_marques+b.moyenne_buts_encaisses)/2).toFixed(2)),buts2=Number(((b.moyenne_buts_marques+a.moyenne_buts_encaisses)/2).toFixed(2));const fiabilite=n=>n>=15?'Bonne base historique':n>=10?'Base moyenne':'Données limitées';
 return{succes:true,analyse:'Analyse issue de l’archive FIFA PRONO',source:'Neon PostgreSQL / résultats enregistrés',equipe1:a,equipe2:b,
 avantages:{victoires:a.taux_victoires>b.taux_victoires?a.equipe:a.taux_victoires<b.taux_victoires?b.equipe:'Égalité',attaque:a.moyenne_buts_marques>b.moyenne_buts_marques?a.equipe:a.moyenne_buts_marques<b.moyenne_buts_marques?b.equipe:'Égalité',defense:a.moyenne_buts_encaisses<b.moyenne_buts_encaisses?a.equipe:a.moyenne_buts_encaisses>b.moyenne_buts_encaisses?b.equipe:'Égalité'},
 buts_attendus:{equipe1:buts1,equipe2:buts2,total:Number((buts1+buts2).toFixed(2))},
 tendances_historiques:{plus_de_1_5:moyenne(a.taux_plus_de_1_5,b.taux_plus_de_1_5),plus_de_2_5:moyenne(a.taux_plus_de_2_5,b.taux_plus_de_2_5),btts:moyenne(a.taux_btts,b.taux_btts)},
 fiabilite:{equipe1:fiabilite(a.matchs),equipe2:fiabilite(b.matchs),nombre_matchs_total:a.matchs+b.matchs},
 qualite_donnees:{niveau_echantillon:Math.min(a.matchs,b.matchs)>=15?'correct':Math.min(a.matchs,b.matchs)>=10?'limite':'faible',archive_partielle:true,avertissements:['Historique construit à partir de résultats saisis dans FIFA PRONO.','Les résultats saisis ne sont pas vérifiés automatiquement par le fournisseur.']},
 contexte,avertissement:'Statistiques descriptives calculées sur les scores enregistrés. Les résultats saisis ne sont pas vérifiés automatiquement et ces tendances ne garantissent aucun résultat.'};
}
module.exports={CATEGORIES,normaliserNom,validerResultat,calculerStatistiques,construireAnalyse};
