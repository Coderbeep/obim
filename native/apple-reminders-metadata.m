// Narrow section/tag adapter adapted from RemCTL, MIT, copyright (c) 2026 RemCTL contributors.
// Upstream d9e934bf25c8f30a620f659268faa9acc4f24e04; license in third-party/RemCTL-LICENSE.txt.
#import "apple-reminders-metadata.h"
#include <dlfcn.h>
#include <stdint.h>

@interface NSObject (ObimReminderMetadata)
+ (id)objectIDWithURL:(NSURL *)url;
- (id)remObjectID;
- (NSUUID *)uuid;
- (id)fetchListWithObjectID:(id)objectID error:(NSError **)error;
- (id)fetchReminderWithObjectID:(id)objectID error:(NSError **)error;
- (id)fetchListSectionsWithListObjectID:(id)objectID error:(NSError **)error;
- (id)fetchRemindersAndSubtasksWithError:(NSError **)error;
- (id)fetchListSectionWithObjectID:(id)objectID error:(NSError **)error;
- (id)initWithStore:(id)store;
- (id)fetchListSectionWithReminderID:(id)objectID error:(NSError **)error;
- (id)hashtagContext;
- (id)hashtags;
- (id)subtaskContext;
- (BOOL)isSubtask;
- (id)fetchRemindersWithError:(NSError **)error;
- (id)updateList:(id)list;
- (id)updateListSection:(id)section;
- (id)updateReminder:(id)reminder;
- (id)sectionsContextChangeItem;
- (id)addListSectionWithDisplayName:(NSString *)name toListSectionContextChangeItem:(id)context;
- (void)setDisplayName:(NSString *)name;
- (void)removeFromList;
- (BOOL)saveSynchronouslyWithError:(NSError **)error;
- (id)initWithMemberIdentifier:(NSUUID *)member groupIdentifier:(nullable NSUUID *)group isObsolete:(BOOL)obsolete modifiedOn:(NSDate *)modified;
- (id)initWithMemberships:(NSArray *)memberships;
- (void)setUnsavedMembershipsOfRemindersInSections:(id)memberships;
- (id)addHashtagWithType:(NSInteger)type name:(NSString *)name;
- (void)removeHashtag:(id)hashtag;
@end

static void require(BOOL condition, NSString *message) {
    if (!condition) @throw [NSException exceptionWithName:@"ObimRemindersMetadata" reason:message userInfo:nil];
}
static void checkError(NSError *error) {
    require(!error, error.localizedDescription ?: @"Apple reminder metadata could not be read.");
}
static id objectID(NSString *identifier, NSString *entity) {
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:identifier];
    require(uuid != nil, @"Apple returned an unsupported reminder identifier. Nothing was changed.");
    NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"x-apple-reminderkit://%@/%@", entity, uuid.UUIDString]];
    id value = [(id)NSClassFromString(@"REMObjectID") objectIDWithURL:url];
    require(value != nil, @"Apple reminder identity could not be resolved.");
    return value;
}
static NSString *identifier(id value) {
    id uuid = [[value remObjectID] uuid];
    require([uuid isKindOfClass:NSUUID.class], @"Apple metadata has no reliable identity.");
    return [uuid UUIDString];
}
static BOOL sameID(id a, id b) {
    return [[[a remObjectID] uuid] isEqual:[[b remObjectID] uuid]];
}
static void requireSelector(id object, NSString *selector) {
    require(object && [object respondsToSelector:NSSelectorFromString(selector)], @"This macOS version does not support the required Reminders metadata operation.");
}
static id openStore(void) {
    require(dlopen("/System/Library/PrivateFrameworks/ReminderKit.framework/ReminderKit", RTLD_NOW | RTLD_LOCAL) != NULL,
            @"Native sections and tags are unavailable on this macOS version.");
    require(dlopen("/System/Library/PrivateFrameworks/ReminderKitInternal.framework/ReminderKitInternal", RTLD_NOW | RTLD_LOCAL) != NULL,
            @"Native section membership cannot be read on this macOS version.");
    id store = [NSClassFromString(@"REMStore") new];
    for (NSString *selector in @[@"fetchListWithObjectID:error:", @"fetchReminderWithObjectID:error:", @"fetchListSectionsWithListObjectID:error:"])
        requireSelector(store, selector);
    return store;
}
static id nativeList(id store, EKCalendar *calendar) {
    NSError *error = nil;
    id list = [store fetchListWithObjectID:objectID(calendar.calendarIdentifier, @"REMCDList") error:&error];
    checkError(error);
    require(list && [[identifier(list) lowercaseString] isEqual:calendar.calendarIdentifier.lowercaseString], @"The selected Apple list identity could not be verified.");
    return list;
}
static id nativeReminder(id store, id list, EKReminder *reminder) {
    require([reminder.calendar.calendarIdentifier caseInsensitiveCompare:identifier(list)] == NSOrderedSame,
            @"The reminder moved outside the selected list. Refresh before syncing.");
    NSError *error = nil;
    id value = [store fetchReminderWithObjectID:objectID(reminder.calendarItemIdentifier, @"REMCDReminder") error:&error];
    checkError(error);
    require(value && sameID([value valueForKey:@"list"], list), @"The native reminder does not belong to the selected list.");
    require([identifier(value) caseInsensitiveCompare:reminder.calendarItemIdentifier] == NSOrderedSame, @"The native reminder identity changed.");
    return value;
}
static BOOL unsectionedError(NSError *error, NSString *reminderID) {
    id entity=error.userInfo[@"REMErrorObjectIDEntityNameKey"];
    id uuid=error.userInfo[@"REMErrorObjectIDUUIDKey"];
    id description=error.userInfo[NSDebugDescriptionErrorKey];
    return [error.domain isEqual:@"com.apple.reminderkit"] && error.code == -3009
        && [entity isKindOfClass:NSString.class] && [entity isEqual:@"REMCDReminder"]
        && [uuid isKindOfClass:NSString.class] && [uuid caseInsensitiveCompare:reminderID] == NSOrderedSame
        && [description isKindOfClass:NSString.class] && [description hasPrefix:@"Reminder does not belong to a user-defined section"];
}
static id sectionOf(id view, id reminder) {
    NSError *error = nil;
    id section = [view fetchListSectionWithReminderID:[reminder remObjectID] error:&error];
    if (error) {
        // This exact not-found response is Apple's persisted unsectioned state, not a failed snapshot.
        require(unsectionedError(error,identifier(reminder)) && !section, @"The reminder's section could not be read safely. Nothing was synced.");
    }
    require(section || error, @"Apple returned an unknown section result. Nothing was treated as unsectioned.");
    return section ?: NSNull.null;
}
static NSArray *readTags(id reminder) {
    requireSelector(reminder, @"hashtagContext");
    id context = [reminder hashtagContext];
    requireSelector(context, @"hashtags");
    id hashtags = [context hashtags];
    require([hashtags isKindOfClass:NSSet.class] || [hashtags isKindOfClass:NSArray.class], @"Native reminder tags are unavailable.");
    NSMutableArray *tags = [NSMutableArray array];
    NSMutableSet *seen = [NSMutableSet set];
    for (id hashtag in hashtags) {
        id name = [hashtag valueForKey:@"name"];
        require([name isKindOfClass:NSString.class] && [name length] > 0 && [name length] <= 500
                && [name rangeOfCharacterFromSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].location == NSNotFound
                && ![name containsString:@"#"], @"A native reminder tag cannot be represented safely.");
        NSString *key = [name lowercaseString];
        require(![seen containsObject:key], @"The reminder contains ambiguous duplicate tags.");
        [seen addObject:key]; [tags addObject:name];
    }
    return [tags sortedArrayUsingSelector:@selector(compare:)];
}
static BOOL deletionContainsChildren(NSDictionary *metadata, NSSet *removed) {
    NSMutableSet *found=[NSMutableSet set];
    for(NSDictionary *row in metadata[@"reminders"]) if([removed containsObject:row[@"id"]]) {
        if(![row[@"childIds"] isKindOfClass:NSArray.class] || ![[NSSet setWithArray:row[@"childIds"]] isSubsetOfSet:removed]) return NO;
        [found addObject:row[@"id"]];
    }
    return [found isEqual:removed];
}
static NSDictionary *readMetadata(id store, id list, NSArray<EKReminder *> *reminders) {
    NSError *error = nil;
    requireSelector(list,@"fetchRemindersAndSubtasksWithError:");
    id all=[list fetchRemindersAndSubtasksWithError:&error];checkError(error);
    require([all isKindOfClass:NSArray.class],@"The complete native reminder catalog is unavailable.");
    NSMutableSet *nativeIDs=[NSMutableSet set];
    for(id reminder in all) [nativeIDs addObject:identifier(reminder)];
    NSSet *eventIDs=[NSSet setWithArray:[reminders valueForKey:@"calendarItemIdentifier"]];
    require(nativeIDs.count==[all count] && [nativeIDs isEqual:eventIDs],@"The list changed while its metadata was read. Refresh before syncing.");
    id sections = [store fetchListSectionsWithListObjectID:[list remObjectID] error:&error];
    checkError(error);
    require([sections isKindOfClass:NSArray.class], @"The section catalog is unavailable. No projects were removed.");
    NSMutableArray *catalog = [NSMutableArray array]; NSMutableSet *sectionIDs = [NSMutableSet set];
    for (id section in sections) {
        require([[section valueForKey:@"listID"] isEqual:[list remObjectID]], @"A section belongs to another Apple list.");
        NSString *sid = identifier(section); id title = [section valueForKey:@"displayName"];
        require([title isKindOfClass:NSString.class] && [title length] > 0, @"A section name is unavailable.");
        require(![sectionIDs containsObject:sid], @"The section catalog contains duplicate identities.");
        [sectionIDs addObject:sid]; [catalog addObject:@{@"id":sid,@"title":title}];
    }
    [catalog sortUsingComparator:^NSComparisonResult(id a,id b){return [a[@"id"] compare:b[@"id"]];}];
    id view = [[NSClassFromString(@"REMListSectionsDataView") alloc] initWithStore:store];
    requireSelector(view, @"fetchListSectionWithReminderID:error:");
    NSMutableArray *items = [NSMutableArray array];
    for (EKReminder *reminder in reminders) {
        id value = nativeReminder(store,list,reminder); id section = sectionOf(view,value); id sid = NSNull.null;
        if (section != NSNull.null) {
            require([[section valueForKey:@"listID"] isEqual:[list remObjectID]], @"The reminder's section moved outside its list.");
            sid = identifier(section); require([sectionIDs containsObject:sid], @"The section catalog changed during the snapshot. Try again.");
        }
        id modified=[value valueForKey:@"lastModifiedDate"];
        require([modified isKindOfClass:NSDate.class],@"Native modification information is unavailable. Nothing was synced.");
        double timestamp=[modified timeIntervalSinceReferenceDate];uint64_t bits;memcpy(&bits,&timestamp,sizeof(bits));
        requireSelector(value,@"subtaskContext");requireSelector(value,@"isSubtask");id childrenContext=[value subtaskContext];
        // Apple gives terminal subtasks no child context; top-level nil remains an unreadable snapshot.
        id children=@[];
        if(childrenContext || ![value isSubtask]) {
            requireSelector(childrenContext,@"fetchRemindersWithError:");NSError *childrenError=nil;
            children=[childrenContext fetchRemindersWithError:&childrenError];checkError(childrenError);
        }
        require([children isKindOfClass:NSArray.class],@"Native subtasks are unreadable. Nothing was synced.");
        NSMutableSet *childIDs=[NSMutableSet set];
        for(id child in children) {
            NSString *childID=identifier(child);
            require(sameID([child valueForKey:@"list"],list) && [nativeIDs containsObject:childID] && ![childID isEqual:reminder.calendarItemIdentifier],@"A subtask moved or cannot be read safely.");
            [childIDs addObject:childID];
        }
        require(childIDs.count==[children count],@"Native subtasks contain ambiguous identities.");
        [items addObject:@{@"id":reminder.calendarItemIdentifier,@"sectionId":sid,@"tags":readTags(value),
                          @"childIds":[[childIDs allObjects] sortedArrayUsingSelector:@selector(compare:)],
                          @"privateRevision":[NSString stringWithFormat:@"%llu",(unsigned long long)bits]}];
    }
    [items sortUsingComparator:^NSComparisonResult(id a,id b){return [a[@"id"] compare:b[@"id"]];}];
    return @{@"sections":catalog,@"reminders":items};
}
static NSDictionary *failure(NSException *exception) {
    return @{@"success":@NO,@"error":exception.reason ?: @"Native reminder metadata is unavailable."};
}
static void preflight(id store,id list,NSDictionary *mutation) {
    NSString *type=mutation[@"type"];
    id save=[[NSClassFromString(@"REMSaveRequest") alloc] initWithStore:store];
    requireSelector(save,@"saveSynchronouslyWithError:");
    if([type isEqual:@"section-upsert"]) {
        id context=[[save updateList:list] sectionsContextChangeItem];
        requireSelector(context,@"setUnsavedMembershipsOfRemindersInSections:");
        NSDictionary *selectors=@{
            @"REMReminderChangeItem":@[@"hashtagContext"],
            @"REMReminderHashtagContextChangeItem":@[@"addHashtagWithType:name:",@"removeHashtag:"],
            @"REMMembership":@[@"initWithMemberIdentifier:groupIdentifier:isObsolete:modifiedOn:"],
            @"REMMemberships":@[@"initWithMemberships:"]};
        for(NSString *name in selectors) for(NSString *selector in selectors[name])
            require([NSClassFromString(name) instancesRespondToSelector:NSSelectorFromString(selector)],@"Required native tag/section writes are unavailable. No task fields were changed.");
    } else if([type isEqual:@"create-section"]) requireSelector(save,@"addListSectionWithDisplayName:toListSectionContextChangeItem:");
    else if([type isEqual:@"rename-section"] || [type isEqual:@"delete-section"]) {
        require([mutation[@"id"] isKindOfClass:NSString.class],@"Inbox is permanent and cannot be renamed or deleted.");
        NSError *error=nil;id section=[store fetchListSectionWithObjectID:objectID(mutation[@"id"],@"REMCDListSection") error:&error];
        checkError(error);require(section && [[section valueForKey:@"listID"] isEqual:[list remObjectID]],@"The section is outside the selected list.");
        requireSelector([save updateListSection:section],[type isEqual:@"rename-section"] ? @"setDisplayName:" : @"removeFromList");
    }
    if([type isEqual:@"section-delete"] || [type isEqual:@"delete-section"])
        require([NSClassFromString(@"REMReminderChangeItem") instancesRespondToSelector:@selector(removeFromList)],@"Guarded native removal is unavailable on this macOS version.");
}
NSDictionary *ObimPreflightReminderMetadata(EKCalendar *calendar, NSArray<EKReminder *> *reminders, NSDictionary *mutation) {
    @try {id store=openStore();id list=nativeList(store,calendar);
        require([readMetadata(store,list,reminders) isEqual:mutation[@"expectedMetadata"]],@"Reminders changed before native preflight.");
        preflight(store,list,mutation);return @{@"success":@YES};
    } @catch(NSException *e){return failure(e);}
}
BOOL ObimReminderMetadataSelfTest(void) {
    NSString *uuid=@"23D21B5C-30F7-4E48-A51D-14DD9FA6B654";
    NSDictionary *info=@{@"REMErrorObjectIDEntityNameKey":@"REMCDReminder",@"REMErrorObjectIDUUIDKey":uuid,NSDebugDescriptionErrorKey:@"Reminder does not belong to a user-defined section"};
    NSError *known=[NSError errorWithDomain:@"com.apple.reminderkit" code:-3009 userInfo:info];
    NSMutableDictionary *missing=[info mutableCopy];[missing removeObjectForKey:@"REMErrorObjectIDUUIDKey"];
    NSDictionary *family=@{@"reminders":@[@{@"id":@"parent",@"childIds":@[@"child"]},@{@"id":@"child",@"childIds":@[]}]};
    return deletionContainsChildren(family,[NSSet setWithArray:@[@"parent",@"child"]])
        && !deletionContainsChildren(family,[NSSet setWithArray:@[@"parent"]])
        && !deletionContainsChildren(family,[NSSet setWithArray:@[@"missing"]])
        && unsectionedError(known,uuid) && !unsectionedError(nil,uuid)
        && !unsectionedError(known,@"another-id")
        && !unsectionedError([NSError errorWithDomain:@"com.apple.reminderkit" code:-3009 userInfo:missing],uuid);
}
NSDictionary *ObimReadReminderMetadata(EKCalendar *calendar, NSArray<EKReminder *> *reminders) {
    @try {id store=openStore(); return @{@"success":@YES,@"metadata":readMetadata(store,nativeList(store,calendar),reminders)};}
    @catch(NSException *exception){return failure(exception);}
}
NSDictionary *ObimWriteReminderMetadata(EKCalendar *calendar, NSArray<EKReminder *> *reminders, NSDictionary *mutation) {
    @try {
        id store=openStore(); id list=nativeList(store,calendar);
        NSDictionary *current=readMetadata(store,list,reminders);
        require([current isEqual:mutation[@"expectedMetadata"]], @"Sections or tags changed before the native write. Refresh before retrying.");
        NSString *type=mutation[@"type"];
        if([type isEqual:@"section-delete"] || [type isEqual:@"delete-section"]) {
            NSSet *removed=[NSSet setWithArray:[type isEqual:@"section-delete"] ? @[mutation[@"id"]] : mutation[@"reminderIds"]];
            require(deletionContainsChildren(current,removed),@"This deletion could remove Apple subtasks outside its confirmed set. Move or delete those subtasks in Apple Reminders first.");
        }
        preflight(store,list,mutation);
        id save=[[NSClassFromString(@"REMSaveRequest") alloc] initWithStore:store];
        requireSelector(save,@"saveSynchronouslyWithError:");
        NSMutableDictionary *details=[NSMutableDictionary dictionary];
        if ([type isEqual:@"create-section"]) {
            id change=[save updateList:list]; id context=[change sectionsContextChangeItem];
            requireSelector(save,@"addListSectionWithDisplayName:toListSectionContextChangeItem:");
            id section=[save addListSectionWithDisplayName:mutation[@"title"] toListSectionContextChangeItem:context];
            require(section!=nil,@"The new section could not be prepared.");
            details[@"section"]=@{@"id":identifier(section),@"title":mutation[@"title"]};
        } else if ([type isEqual:@"rename-section"] || [type isEqual:@"delete-section"]) {
            id sid=mutation[@"id"];
            if (sid!=NSNull.null) {
                NSError *error=nil; id section=[store fetchListSectionWithObjectID:objectID(sid,@"REMCDListSection") error:&error];
                checkError(error); require(section && [[section valueForKey:@"listID"] isEqual:[list remObjectID]], @"The section is no longer in the selected list.");
                id change=[save updateListSection:section];
                if ([type isEqual:@"rename-section"]) {
                    requireSelector(change,@"setDisplayName:"); [change setDisplayName:mutation[@"title"]];
                    details[@"section"]=@{@"id":sid,@"title":mutation[@"title"]};
                } else {requireSelector(change,@"removeFromList");[change removeFromList];}
            }
            if ([type isEqual:@"delete-section"]) {
                NSSet *ids=[NSSet setWithArray:mutation[@"reminderIds"]];
                for(EKReminder *reminder in reminders) if([ids containsObject:reminder.calendarItemIdentifier]) {
                    id change=[save updateReminder:nativeReminder(store,list,reminder)];
                    requireSelector(change,@"removeFromList"); [change removeFromList];
                }
            }
        } else if ([type isEqual:@"section-upsert"] || [type isEqual:@"section-delete"]) {
            NSString *rid=mutation[@"id"]; EKReminder *ek=nil;
            for(EKReminder *r in reminders) if([r.calendarItemIdentifier isEqual:rid]) {ek=r;break;}
            require(ek!=nil,@"The reminder no longer exists in the selected list.");
            id value=nativeReminder(store,list,ek); id change=[save updateReminder:value];
            if ([type isEqual:@"section-delete"]) {requireSelector(change,@"removeFromList");[change removeFromList];}
            else {
                id target=mutation[@"sectionId"]; id group=nil;
                if(target!=NSNull.null) {
                    NSError *error=nil; id section=[store fetchListSectionWithObjectID:objectID(target,@"REMCDListSection") error:&error];
                    checkError(error);require(section && [[section valueForKey:@"listID"] isEqual:[list remObjectID]], @"The destination section is outside the selected list.");
                    group=[[section remObjectID] uuid];
                }
                NSDictionary *oldMetadata=nil;
                for(NSDictionary *row in current[@"reminders"]) if([row[@"id"] isEqual:rid]) {oldMetadata=row;break;}
                id oldSection=oldMetadata[@"sectionId"];
                if (![oldSection isEqual:target]) {
                    id context=[[save updateList:list] sectionsContextChangeItem];
                    requireSelector(context,@"setUnsavedMembershipsOfRemindersInSections:");
                    id membership=[[NSClassFromString(@"REMMembership") alloc] initWithMemberIdentifier:[[value remObjectID] uuid] groupIdentifier:group isObsolete:NO modifiedOn:NSDate.date];
                    require(membership!=nil,@"The section membership change could not be prepared.");
                    id memberships=[[NSClassFromString(@"REMMemberships") alloc] initWithMemberships:@[membership]];
                    [context setUnsavedMembershipsOfRemindersInSections:memberships];
                }
                id hashtagContext=[change hashtagContext];
                requireSelector(hashtagContext,@"addHashtagWithType:name:");requireSelector(hashtagContext,@"removeHashtag:");
                NSArray *desired=mutation[@"tags"]; NSMutableDictionary *wanted=[NSMutableDictionary dictionary];
                for(NSString *tag in desired) wanted[tag.lowercaseString]=tag;
                NSMutableSet *present=[NSMutableSet set];
                for(id tag in [[value hashtagContext] hashtags]) {
                    NSString *name=[tag valueForKey:@"name"];NSString *key=name.lowercaseString;
                    if(!wanted[key]) [hashtagContext removeHashtag:tag];else [present addObject:key];
                }
                for(NSString *key in wanted) if(![present containsObject:key]) [hashtagContext addHashtagWithType:1 name:wanted[key]];
            }
        } else require(NO,@"Unsupported native reminder metadata mutation.");
        id finalStore=openStore();id finalList=nativeList(finalStore,calendar);
        require([readMetadata(finalStore,finalList,reminders) isEqual:current],@"The complete reminder catalog, native revisions, sections or tags changed before saving. Refresh before retrying.");
        NSError *error=nil; require([save saveSynchronouslyWithError:&error], error.localizedDescription ?: @"The native metadata write failed.");
        details[@"success"]=@YES;return details;
    } @catch(NSException *exception){return failure(exception);}
}
