/**
 * WORDS MANY BRANDS USE (s481 SUGGEST-PROMPT). A word on this list is an ordinary word for a food, a flavour or a way it
 * is made, so it cannot be the one word that makes a suggested phrase THIS product's own (`whyNotPhrase()`'s shelf rule).
 * A product's own words (`uncrustables`, `emperador`, `whopper`) are used by a handful of brands and are not here.
 *
 * Data, not judgment: every word (folded with `foldPhraseToken()`, 3 letters or more, no digits) that appears in the
 * names of at least 60 different brands in Open Food Facts (ODbL; `OffFood`, duplicates left out), measured 2026-12-05
 * read-only on the box. Re-derive the counts (one row per word); then fold each word, a folded word taking the count of
 * its MOST-used spelling (the max, not the sum: the sum keeps 2141 words), and keep >= 60:
 *   select t, count(distinct b) from (select distinct lower("brandName") b, t from "OffFood",
 *     regexp_split_to_table(translate(lower(name),'áéíóúñü''’','aeiounu'),'[^a-z0-9%]+') t
 *     where "duplicateOfBarcode" is null and "brandName" is not null and length(t) >= 2) x group by t having count(distinct b) >= 3;
 * 2013 words.
 */
export const MANY_BRAND_WORDS: ReadonlySet<string> = new Set(`
  acai aceite active added adobo advanced agave aged ahi ail aioli air alaska alaskan albacore alcohol alcoholic aldi
  ale alfredo all alla almond almondmilk alo aloo alternative amande amaretto amber american anana anchovy ancient and
  andouille angel angu animal antioxidant antipasto aop apple applesauce applewood apricot arborio aromatic arrabbiata
  arrabiata arroz art artichoke artificial artificially artisan artisanal arugula asada asiago asian asparagu assorted
  assortment atlantic aubergine aussy australian authentic autumn aux avec avena avocado avoine baby back bacon bag
  bagel baguette baja bake baked baker bakery bakewell baking baklava balance ball balsamic balsamico bamboo banana
  banane bang banh banoffee bao bar barbacoa barbecue barbeque barista bark barley barre barrel basa base based basil
  basilic basmati bass batch batter battered bavarian bay bbq bean bear bee beef beer beet beetroot belgian bell bella
  belly belt berry best better beurre beverage big biltong bio biologique birria birthday biryani biscotti biscuit
  bison bisque bistro bit bite bitter black blackberry blackcurrant blackened blanc blanched blanco blast ble blend
  blended bleu bliss block blonde blondy blood bloody bloomer blossom blt blue blueberry boba boeuf boil boiled
  boisson bold bologna bolognaise bolognese bomb bombay bon bone boneless boost boston bottle bottom bouchee bouillon
  boule bourbon bowl box boy braised bran brand brat bratwurst brazil brazilian bread breadcrumb breaded breadstick
  break breakfast breast brew brewed brine brioch brisket british brittle broad broccoli bronz brooky broth brown
  browny brulee bruschetta brussel bry bubble bubblegum buckwheat buffalo bulgogi bulgur bulk bun bunny burger burnt
  burrata burrito burst but butter buttercream buttered butterflied butterfly buttermilk butternut butterscotch
  buttery button cabbage cacahu cacao cacio caesar cafe caffeine cage cajou cajun cake calabrese calabrian calamari
  calcium california calory calzone camembert campfire can canadian canard candied candy cane canned cannellini
  cannelloni canola caper cappuccino caprese capsicum caramel caramelised caramelized carb carbonara carbonated
  cardamom caribbean carmel carne carnita carolina carotte carrot casein cashew cassava casserole caught cauliflower
  cavatappi caviar cayenne celebration celery center cereal cereale certified cesar chai challah chamoy champagne
  champignon chana char charcutery chargrilled cheddar chedder cheese cheeseburger cheesecake cheesesteak cheesy chef
  cherry chestnut chew chewy chia chicago chicharrone chick chicken chickn chickpea chile chili chill chilled chilli
  chily chimichurri chinese chip chipolata chipotle chive choc choco chocolat chocolate chocolatey chocolaty choice
  chop chopped chorizo chou chow chowder christma chuck chunk chunky churro chutney ciabatta cider cilantro cinnamon
  cioccolato citron citru city clam classic classico clean clear cling clotted clover club cluster coarse coated
  coating cob cobb cobbler cocktail coco cocoa coconut cod coffee coho coin cola colada colby cold cole coleslaw
  collagen collection color colossal com combo company complet complete compote comte con concentrate concentrated
  concord condensed cone confetti confiture cook cooked cooking cooky cool cordial cordon coriander corn cornbread
  corned cornichon cornish cosmic costco cotija cottage cotton cou count country couscou covered cow cowboy crab
  cracked cracker craft crafted cranberry crazy cream creamed creamer creamery creamy creatine crema creme cremeux
  creole crepe crevette crinkle crisp crispbread crispy croissant cross crouton cru crumb crumbed crumble crumbled
  crunch crunchy crush crushed crust crusted crusty cuban cube cubed cucumber cuisine cuit cultured cumin cup cupcake
  curd cured curl curly currant curried curry custard cut cutlet daily dairy dal danish dark date day decadent
  decorated deep deglet del deli deliciou deliciously delight delux demi derable dessert deveined diced diet digestive
  dijon dill dinde dinkel dinner dip dipped dipper dipping dirty dish dog dolce dolive donut dop double douce dough
  doughnut doux dragon dream dressed dressing dried drink drinking drizzle drizzled drop drumstick dry dubai duck
  dulce dumpling duo durum dusted dutch earl earth easter eastern easy eat edam edamame edition egg eggnog eggplant
  elbow elderberry elderflower electrolyte elite emmental empanada enchilada end energy england english enriched
  entier espresso essential european evaporated everyday everything exotic express extra extract extreme eye fajita
  falafel fall family famou fancy farfalle farine farm farmer farmhouse farro fashioned fat fava feast fed fennel
  fermented festive feta fettuccine fiber fibre fiery fiesta fig filet filled fillet filling filtered fine finely
  finest finger fire firecracker fired firm first fish fit five fizzy flake flaked flaky flame flamin flan flank
  flapjack flat flatbread flavor flavored flavour flavoured flax flaxseed fleur flocon florentine floret flour flower
  fluffy focaccia fondant food for forest formula four fra frai fraise framboise frank frankfurter frappe free freez
  french fresca fresco fresh freshly fried friendly fritter from fromage frosted frosting frozen fruit fruity fry
  fudge fuel fuji full fully fume fumee fun fusilli fusion gainer gala galette galleta gallo gammon ganach garbanzo
  garden garlic gel gelatin gelato gem general genoa genovese german ghee gherkin ghost giant giardiniera gift ginger
  gingerbread ginseng glace glaz glazed glow gluten glutinou gmo gnocchi goat gochujang goddess goji gold golden good
  goodness gooey goreng gorgonzola gouda goujon gourmet grade graham grain graine gran grana grand grande granola
  granulated grape grapefruit grapeseed grass grated gratin gravy great grec greek green grey grill grilled grilling
  grissini grit ground grown gruy gruyere guacamole guava gum gumbo gummi gummy gut gyoza habanero hach haddock hair
  halal half halloumi halloween halve ham hamburger hand handcrafted handmade happy hard hardwood haricot harina
  harissa harvest hash hatch havarti hawaiian hazelnut head health healthy heart hearty heat heavenly heavy heirloom
  hemp herb herbal herbe heritage herring hibiscu hickory high hill himalayan hint hnchen hoagy hoisin hole holiday
  home homemade homestyle honey honeycomb honeycrisp hoop horchata horseradish hot hotdog houmou house huile hulled
  hummu hydrate hydration iberico ice icecream iced icing imitation immune immunity imp imported inc inch indian
  indulgent infused ingredient inspired instant integral intense ipa irish iron island iso isolate italian italiano
  jack jackfruit jaffa jalapeno jalepeno jam jamaican jambalaya jambon jamon japanese jasmine jelly jerk jerky jersey
  joghurt joint joy juice juicy jumbo just kaiser kalamata kale katsu kebab kefir kernel ketchup keto kettle key kick
  kickin kid kidney kielbasa kimchi king kit kitchen kiwi kombucha konjac korean korma kosher kung lactose lady lail
  lait laksa lamb lancienne large lasagna lasagne latte lava lavash lavender layer layered leaf lean leave lebanese
  lech lee leek leg legume leicester lemon lemonade lemongrass lentil lentille less lettuce licorice life light
  lightly like lima lime limeade limited limon limoncello linguine link linseed liquid liquorice lite little live
  liver loaded loaf lobster log loin lollipop lolly london long lorraine lotu loui louisiana love lover low lower
  lowfat lunch luncheon luxury lychee mac maca macadamia macaron macaroni macaroon macchiato mackerel madagascar made
  madra magic mahi mai maiz malt malted man manchego mandarin mango mangue manuka manzanilla maple maraschino marble
  margarine margarita margherita maria marinade marinara marinated marine market marmalade marsala marshmallow mary
  marzipan masala mascarpone mash mashed mass massaman matcha mate mature maui max mayo mayonnaise mct meal meat
  meatball meatless meatloaf med medallion mediterranean medium medjool medley mega mein melange melon melt melting
  meringue mesquite mex mexican meyer microwave middle miel mighty mignon milano mild milk milkfat milkshake milled
  millet mince minced minestrone mini mint minute miso mit mix mixed mocha mochi modena moisture mojito molass monkey
  monster monterey montreal moon moose more morning moroccan mortadella mountain mouss moutarde movy mozarella
  mozzarella muenster muesli muffin mug multi multigrain munch mung muscle mushroom mussel mustard naan nacho naked
  nashville natur natural naturally nature naturel navy nduja neapolitan nectar neon new nib nice night nigiri nog
  noir noisette noix non nonfat noodle nori north northern norwegian not nougat nouille nudeln nugget nut nutrition
  nutritional nutty oak oat oatmeal oatmilk oaty ocean octopu off oil okra old oliva olive oliven omega one onigiri
  onion only orange orchard oregano oreo organic oriental original orzo other ounce our out oven over overnight own
  oyster pacific pack packed packet pad padano paella pain paleo palm pan pancake pancetta pane paneer panettone
  panini panko pao papaya paper pappardelle paprika para paradise paratha parboiled parfait parm parma parmesan
  parmigiana parmigiano parsley part party passata passion passionfruit pasta paste pasteurized pastor pastrami pastry
  pasture patate patch pate patty pave pea peach peanut pear pearl pecan pecorino peel peeled penne pepe pepita pepite
  pepper peppercorn peppered peppermint pepperoni peptide per perfect perfectly performance peri peruvian pesto petit
  petite philly pho picante pickle pickled pico piece pierogi pig pilaf pilau piment pimento pimiento pina pine
  pineapple pink pinto pinwheel piri pistachio pita pitta pitted pizza plain plant plantain plate platter plu plum
  poblano pocket pod poi poitrine poivre poke polenta polish pollo pollock pomegranate pomme pomodoro pop popcorn
  popped popper popping poppy poppyseed porc porcini pork porridge port portion portobello portuguese pot potato
  potsticker pouch poulet pound pour powder powdered power praline prawn pre premium prepared preserve preserved
  pressed pretzel primavera prime pro probiotic process processed product prosciutto protein proteina proteine protien
  provolone prune pub pudding puff puffed pulled pulp pumpernickel pumpkin punch punjabi pur pure puree purple purpose
  puttanesca quail quality quark quarter queen queijo quesadilla queso quich quick quinoa quot radish ragu rainbow
  raised raisin ramen ranch range rasberry rasher raspberry ravioli raw ready real recipe recovery red reduced reese
  refined refried reggiano regular rei relish replacement reserve restaurant rhubarb rib ribeye rice riced rich
  ricotta ridge rigate rigatoni rind ring ripe ripened ripple rising risotto river riz road roast roasted roasting
  rock rocket rocky roll rolled romaine romano root rose rosemary rote roti rotini rotissery rouge round royal rub
  ruby rum rump run rush russet rustic rye sabor saffron sage sal salad salade salame salami salat sale salmon salsa
  salt salted saltine salty samosa sampler san sandwhich sandwich santa sardine satay sauce sauciss saucisson
  sauerkraut saumon sausage saveur savory savoury scallion scallop scalloped scampi schnitzel scone scotch scottish
  scramble sea seafood season seasonal seasoned seasoning seaweed sec seed seeded seedless sel select selection self
  seltzer semi semolina serrano serve sesame set seven shake shallot shanghai shape shaped shark sharp shaved shawarma
  sheet shell shelled shepherd sherbet shiitake shoot shop short shortbread shortcake shot shoulder shred shredded
  shrimp sichuan sicilian side signature silver simmer simple simply sin singapore single sirloin sirop six siz sized
  skewer skillet skim skimmed skin skinless skinny skirt skyr slaw slice sliced slider slim slivered sloppy slow small
  smart smash smashed smoke smoked smokehouse smokey smoky smooth smoothy smore snack snacker snacking snap
  snickerdoodle snow soba sockeye soda sodium soft soja sole solid sorbet soup soupe sour sourdough south southern
  southwest southwestern souvlaki soy soya soybean soymilk spaghetti spanish sparkling spear special specialty
  speculoo spelt spice spiced spicy spinach spiral splash split sponge sport spray spread spreadable spring sprinkle
  spritz sprout sprouted square squash squeez squeezable squeezed squid sriracha star starch starter steak steakhouse
  steam steamed steel stem stew stewed stick sticky stir stix stock stone stracciatella straight strained straw
  strawberry streaky street streusel string strip stroganoff strong strudel stuffed stuffing style sub sucre sugar
  suiss sultana summer sun sundae sundried sunflower sunny sunrise sunshine super superfood support supreme surimi
  sushi swai swedish sweet sweetcorn sweetened sweetener swirl swiss syrup szechuan table taco taffy tagliatelle
  tahini tail take tallow tamale tamari tamarind tandoori tangerine tangy tapenade tapioca taro tart tartar tarte
  tartinade taste tasty tater tea tempeh tempura tender tenderloin teriyaki terre tex texa thai thc the theater thick
  thigh thin thon thousand three thyme tidbit tiger tikka tilapia time tin tiny tip tiramisu toast toasted toaster
  toasty toffee tofu tom tomate tomaten tomatillo tomato tonic tonkotsu top topped topper topping tortellini
  tortelloni tortilla tostada tot track traditional trail tranch tray treat tree tri trio triple tropical trout true
  truffle tso tuna turkey turkish turmeric turnover turtle tuscan twice twin twist twisted two type tzatziki ube udon
  ultimate ultra umami unbleached uncooked uncured und unfiltered unflavored unicorn unsalted unsmoked unsweetened
  usda valentine valley value vanilla vanille variety veal veg vegan vege vegetable vegetarian veggy velvet venison
  vera verde vermicelli vermont very viande vienna vietnamese vinaigrette vindaloo vine vinegar vintage virgin
  virginia vital vodka vre wafer waffle wagyu walnut wasabi water watermelon wavy wedding wedge wellness west western
  wheat wheel whey while whip whipped whipping whiskey white whole wholegrain wholemeal wholesome wide wild wildberry
  wildflower wine wing winter wisconsin with wok wonton wood worcestershire workout world worm wrap wrapped yakisoba
  yam yaourt yeast yellow yellowfin yerba yoghurt yogourt yogurt yolk york yorkshire you young your yum yuzu zaatar
  zealand zero zest zesty ziti zucchini
`.split(/\s+/).filter(Boolean));
